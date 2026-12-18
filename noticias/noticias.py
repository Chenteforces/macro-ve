"""Portal de noticias económicas de Venezuela (corre en GitHub Actions cada ~30 min).

1. Lee feeds RSS de medios económicos venezolanos y búsquedas de Google News.
2. Descarta lo ya visto y las repetidas (mismo titular normalizado).
3. La IA (GitHub Models, gratis) puntúa por lote la importancia de los titulares nuevos.
4. Para las importantes, baja el texto del artículo y la IA redacta una nota breve (titular, dato,
   por qué importa, contexto) usando SOLO el artículo y los últimos datos de data/datos.json.
5. Guarda data/noticias.json (más reciente primero) y avisa al teléfono vía ntfy.

Variables de entorno: GITHUB_TOKEN (acceso a GitHub Models), NTFY_TOPIC (opcional, avisos),
APP_URL (URL pública de la app), NOTICIAS_DIR (carpeta data/; por defecto ./data).
Uso local de prueba:  python noticias.py --sin-avisos
"""
import datetime as dt
import email.utils
import hashlib
import json
import os
import re
import sys
import time
import unicodedata
import warnings
from pathlib import Path
from urllib.parse import quote
from xml.etree import ElementTree as ET

import requests
from bs4 import BeautifulSoup

warnings.filterwarnings("ignore")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"
DATA = Path(os.environ.get("NOTICIAS_DIR", "data"))
NOTAS_F, ESTADO_F, DATOS_F = DATA / "noticias.json", DATA / "noticias_estado.json", DATA / "datos.json"
APP_URL = os.environ.get("APP_URL", "").rstrip("/") + "/"
MODELOS = ["openai/gpt-4.1-mini", "openai/gpt-4o-mini"]
API_IA = "https://models.github.ai/inference/chat/completions"

UMBRAL = 7              # puntaje mínimo (0-10) para redactar
MAX_POR_CORRIDA = 5     # notas redactadas por corrida
MAX_NOTAS_DIA = 20      # notas por día (UTC)
MAX_LLAMADAS_DIA = 120  # tope propio, por debajo del límite gratuito de GitHub Models
VENTANA_H = 36          # solo noticias publicadas en las últimas N horas
CONSERVAR = 300         # notas guardadas en noticias.json

DIRECTOS = [
    ("Finanzas Digital", "https://www.finanzasdigital.com/feed/"),
    ("Banca y Negocios", "https://www.bancaynegocios.com/feed/"),
    ("Descifrado", "https://www.descifrado.com/feed/"),
    ("El Nacional", "https://www.elnacional.com/economia/feed/"),
]
GN = "https://news.google.com/rss/search?q={q}+when:1d&hl=es-419&gl=VE&ceid=VE:es-419"
BUSQUEDAS = [
    'economía Venezuela', 'BCV Venezuela', '"dólar oficial" OR "tipo de cambio" Venezuela',
    'PDVSA OR petróleo Venezuela', 'inflación Venezuela', 'Venezuela sanciones OR OFAC OR licencia petrolera',
    'Venezuela bancos OR crédito OR encaje', 'Venezuela exportaciones OR importaciones OR aranceles',
    'Venezuela inversión OR empresas OR SENIAT',
]
CATEGORIAS = ["Cambiario", "Precios", "Petróleo y energía", "Finanzas y banca", "Fiscal",
              "Comercio exterior", "Política económica", "Empresas e inversión", "Internacional"]

ahora = dt.datetime.now(dt.timezone.utc)
log_lineas = []


def log(msg):
    linea = f"{dt.datetime.now(dt.timezone.utc):%H:%M:%S} {msg}"
    print(linea, flush=True)
    log_lineas.append(linea)


def norm(t: str) -> str:
    t = unicodedata.normalize("NFKD", t.lower())
    t = "".join(c for c in t if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9 ]+", " ", t).strip()


def clave(titulo: str) -> str:
    return hashlib.sha1(" ".join(norm(titulo).split()[:14]).encode()).hexdigest()[:12]


def palabras(t):
    return {w for w in norm(t).split() if len(w) > 3}


def parecidas(a, b) -> bool:
    pa, pb = palabras(a), palabras(b)
    return bool(pa and pb) and len(pa & pb) / min(len(pa), len(pb)) >= 0.7


def leer_json(p, defecto):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return defecto


def guardar_json(p, obj):
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, p)


def limpiar_html(s: str) -> str:
    return re.sub(r"\s+", " ", BeautifulSoup(s or "", "lxml").get_text(" ")).strip()


# ---------------------------------------------------------------- 1. recolección
def leer_feed(url, fuente_fija=None):
    r = requests.get(url, headers={"User-Agent": UA}, timeout=25, verify=False)
    r.raise_for_status()
    salida = []
    for it in ET.fromstring(r.content).findall(".//item"):
        titulo = limpiar_html(it.findtext("title") or "")
        fuente = fuente_fija
        if not fuente:  # Google News: "Titular - Medio"
            src = it.find("source")
            fuente = (src.text if src is not None else "").strip() or "Google News"
            if titulo.endswith(" - " + fuente):
                titulo = titulo[: -len(fuente) - 3].strip()
        try:
            fecha = email.utils.parsedate_to_datetime(it.findtext("pubDate")).astimezone(dt.timezone.utc)
        except Exception:
            fecha = ahora
        resumen = "" if not fuente_fija else limpiar_html(it.findtext("description") or "")[:400]
        if titulo:
            salida.append({"id": clave(titulo), "titulo": titulo, "fuente": fuente, "url": (it.findtext("link") or "").strip(),
                           "fecha": fecha.isoformat(timespec="minutes"), "resumen": resumen, "gn": not fuente_fija})
    return salida


def recolectar():
    items, errores = [], []
    for fuente, url in DIRECTOS:
        try:
            items += leer_feed(url, fuente)
        except Exception as e:
            errores.append(f"{fuente}: {str(e)[:80]}")
    for q in BUSQUEDAS:
        try:
            items += leer_feed(GN.format(q=quote(q)))
        except Exception as e:
            errores.append(f"GN '{q}': {str(e)[:80]}")
    for e in errores:
        log(f"Fuente con problema: {e}")
    limite = ahora - dt.timedelta(hours=VENTANA_H)
    items = [x for x in items if dt.datetime.fromisoformat(x["fecha"]) >= limite]
    # una entrada por titular; se prefiere el feed directo (trae resumen y enlace real)
    unicos = {}
    for x in sorted(items, key=lambda x: x["gn"]):
        unicos.setdefault(x["id"], x)
    return list(unicos.values()), errores


# ---------------------------------------------------------------- texto del artículo
def url_real_gn(url):
    gid = url.split("/articles/")[1].split("?")[0]
    p = requests.get(f"https://news.google.com/rss/articles/{gid}", headers={"User-Agent": UA}, timeout=20)
    nodo = BeautifulSoup(p.text, "lxml").select_one("c-wiz > div[jscontroller]")
    sg, ts = nodo.get("data-n-a-sg"), nodo.get("data-n-a-ts")
    req = ["Fbv4je", f'["garturlreq",[["X","X",["X","X"],null,null,1,1,"US:en",null,1,null,null,null,null,null,0,1],'
                     f'"X","X",1,[1,1,1],1,1,null,0,0,null,0],"{gid}",{ts},"{sg}"]']
    r = requests.post("https://news.google.com/_/DotsSplashUi/data/batchexecute", timeout=20,
                      headers={"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "User-Agent": UA},
                      data=f"f.req={quote(json.dumps([[req]]))}")
    return json.loads(json.loads(r.text.split("\n\n")[1])[0][2])[1]


def texto_articulo(item):
    url = item["url"]
    try:
        if "news.google.com" in url:
            url = url_real_gn(url)
            item["url"] = url
        r = requests.get(url, headers={"User-Agent": UA}, timeout=25, verify=False)
        sopa = BeautifulSoup(r.content, "lxml")
        for t in sopa(["script", "style", "nav", "footer", "aside", "form", "header"]):
            t.decompose()
        raiz = sopa.find("article") or sopa
        parrafos = [p.get_text(" ", strip=True) for p in raiz.find_all("p")]
        texto = "\n".join(p for p in parrafos if len(p) > 50)
        return texto[:6000]
    except Exception as e:
        log(f"No se pudo leer el artículo ({str(e)[:60]}): {item['titulo'][:60]}")
        return ""


# ---------------------------------------------------------------- IA (GitHub Models)
class SinCuota(Exception):
    pass


def ia(mensajes, estado, max_tokens=1200):
    token = os.environ.get("GITHUB_TOKEN")
    if not token:
        raise SinCuota("falta GITHUB_TOKEN")
    if estado["cuota"]["llamadas"] >= MAX_LLAMADAS_DIA:
        raise SinCuota("tope diario propio alcanzado")
    for modelo in MODELOS:
        for intento in range(3):
            estado["cuota"]["llamadas"] += 1
            r = requests.post(API_IA, timeout=120, headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                              json={"model": modelo, "messages": mensajes, "temperature": 0.3, "max_tokens": max_tokens,
                                    "response_format": {"type": "json_object"}})
            if r.status_code == 429:
                espera = int(r.headers.get("retry-after", "0") or 0)
                if 0 < espera <= 60 and intento < 2:
                    time.sleep(espera + 1)
                    continue
                log(f"Límite de {modelo} alcanzado; se prueba el siguiente modelo")
                break
            if not r.ok:
                log(f"IA {modelo}: {r.status_code} {r.text[:150]}")
                break
            try:
                txt = r.json()["choices"][0]["message"]["content"]
            except Exception:
                log(f"IA {modelo}: respuesta inesperada {r.text[:120]!r}")
                break
            time.sleep(4)  # respeta el límite por minuto
            try:
                return json.loads(txt)
            except json.JSONDecodeError:
                m = re.search(r"\{.*\}", txt, re.S)
                if m:
                    return json.loads(m.group(0))
                log(f"Respuesta no JSON de {modelo}")
                break
    raise SinCuota("ningún modelo respondió")


SISTEMA_FILTRO = """Eres editor jefe de una mesa de noticias económicas sobre Venezuela. Tu lector es un economista
que sigue la coyuntura venezolana. Evalúa cada titular y asigna "puntaje" de 0 a 10 según su importancia ECONÓMICA:
9-10: dato oficial nuevo o decisión mayor (BCV: tipo de cambio con movimiento fuerte, inflación, reservas, encaje, tasas;
      medidas fiscales/tributarias; licencias o sanciones petroleras; producción/exportación petrolera; acuerdos
      económicos internacionales relevantes; cambios regulatorios importantes).
7-8:  hechos económicos relevantes con cifras (crédito, banca, comercio exterior, inversión, empresas grandes,
      precios, salarios, presupuesto), análisis de fuentes serias con datos nuevos.
4-6:  notas de servicio rutinarias (p. ej. "precio del dólar hoy" sin movimiento notable), temas sectoriales menores.
0-3:  política sin contenido económico, sucesos, deportes, farándula, opinión sin datos, publicidad, otros países sin
      vínculo con Venezuela.
Marca "repetida_de" con el índice de otro titular de la lista que cuente LA MISMA noticia (o null), y "ya_publicada": true
si coincide con alguna de las notas ya publicadas que se te listan. Asigna "categoria" de esta lista: """ + ", ".join(CATEGORIAS) + """.
Responde SOLO JSON: {"items":[{"i":0,"puntaje":0,"categoria":"...","repetida_de":null,"ya_publicada":false}, ...]}"""

SISTEMA_REDACTOR = """Eres comunicador social especializado en economía venezolana y escribes para una app de indicadores
dirigida a economistas. Redacta una nota breve, clara y neutral en español, a partir del ARTÍCULO FUENTE.
Reglas estrictas:
- Usa SOLO hechos y cifras presentes en el ARTÍCULO FUENTE o en DATOS DE CONTEXTO. No inventes cifras, fechas, nombres
  ni citas. Si algo no está en el material, no lo digas.
- Escribe con tus propias palabras; no copies frases largas del artículo.
- "cuerpo": 2 o 3 párrafos cortos (máx. ~60 palabras cada uno): qué pasó, el dato, quién lo dice.
- "importa": 1-2 frases sobre por qué importa para la economía venezolana (efecto en precios, tipo de cambio, crédito,
  ingresos petroleros, etc.). Puedes relacionarlo con DATOS DE CONTEXTO citando el valor y su fecha.
- "dato": la cifra principal de la noticia {"v": "valor con unidad", "t": "qué es"} o null si no hay cifra.
- "titular": máx. 90 caracteres, informativo, sin clickbait. "bajada": una frase de máx. 160 caracteres.
- Unidades explícitas (Bs, US$, %, barriles diarios) y fechas tal como aparecen.
Responde SOLO JSON: {"titular":"","bajada":"","cuerpo":["",""],"importa":"","dato":null,"categoria":""}"""


def contexto_macro():
    d = leer_json(DATOS_F, {})
    try:
        kpis = d["secciones"][0]["subs"][0]["kpis"]
        return "\n".join(f"- {k['t']}: {k['v']} {k.get('u', '')} ({k.get('n', '')})" for k in kpis if k.get("v") not in (None, "–"))
    except Exception:
        return "(sin datos de contexto)"


def filtrar(candidatos, publicadas, estado):
    lista = "\n".join(f"[{i}] ({x['fuente']}) {x['titulo']}" + (f" — {x['resumen'][:160]}" if x['resumen'] else "")
                      for i, x in enumerate(candidatos))
    previas = "\n".join(f"- {n['titular']}" for n in publicadas[:30]) or "(ninguna)"
    res = ia([{"role": "system", "content": SISTEMA_FILTRO},
              {"role": "user", "content": f"NOTAS YA PUBLICADAS:\n{previas}\n\nTITULARES NUEVOS:\n{lista}"}], estado, 2500)
    salida = {}
    for r in res.get("items", []):
        try:
            salida[int(r["i"])] = r
        except (KeyError, TypeError, ValueError):
            pass
    return salida


def redactar(item, relacionados, estado):
    texto = texto_articulo(item)
    if len(texto) < 300:
        texto = (item.get("resumen") or "") + "\n" + texto
    material = (f"TITULAR ORIGINAL: {item['titulo']}\nMEDIO: {item['fuente']}\nFECHA: {item['fecha']}\n"
                f"OTROS TITULARES SOBRE LO MISMO: {'; '.join(relacionados) or 'ninguno'}\n\n"
                f"ARTÍCULO FUENTE:\n{texto.strip() or '(solo se dispone del titular; escribe una nota muy breve sin agregar datos)'}\n\n"
                f"DATOS DE CONTEXTO (base Macro VE, oficiales salvo que diga lo contrario):\n{contexto_macro()}")
    n = ia([{"role": "system", "content": SISTEMA_REDACTOR}, {"role": "user", "content": material}], estado, 1200)
    cuerpo = n.get("cuerpo") or []
    if isinstance(cuerpo, str):
        cuerpo = [p for p in cuerpo.split("\n") if p.strip()]
    if not n.get("titular") or not cuerpo:
        raise ValueError("nota incompleta")
    dato = n.get("dato") if isinstance(n.get("dato"), dict) and n["dato"].get("v") else None
    return {"titular": n["titular"].strip()[:120], "bajada": (n.get("bajada") or "").strip()[:220],
            "cuerpo": [str(p).strip() for p in cuerpo][:4], "importa": (n.get("importa") or "").strip(), "dato": dato,
            "solo_titular": len(texto.strip()) < 300}


# ---------------------------------------------------------------- avisos (ntfy)
EMOJI = {"Cambiario": "currency_exchange", "Precios": "shopping_cart", "Petróleo y energía": "oil_drum",
         "Finanzas y banca": "bank", "Fiscal": "classical_building", "Comercio exterior": "ship",
         "Política económica": "scroll", "Empresas e inversión": "factory", "Internacional": "globe_with_meridians"}


def avisar(nota):
    topic = os.environ.get("NTFY_TOPIC", "").strip()
    if not topic or "--sin-avisos" in sys.argv:
        return False
    try:
        r = requests.post("https://ntfy.sh/", timeout=20, json={
            "topic": topic, "title": nota["titular"], "message": nota["bajada"] or nota["importa"][:200],
            "click": f"{APP_URL}#noticias/{nota['id']}", "tags": [EMOJI.get(nota["categoria"], "newspaper")],
            "priority": 4 if nota["puntaje"] >= 9 else 3})
        return r.ok
    except Exception as e:
        log(f"Aviso no enviado: {str(e)[:80]}")
        return False


# ---------------------------------------------------------------- principal
def main():
    notas_doc = leer_json(NOTAS_F, {"notas": []})
    notas = notas_doc.get("notas", [])
    estado = leer_json(ESTADO_F, {})
    primera = not estado
    estado.setdefault("vistos", {})
    estado.setdefault("pendientes", [])
    hoy = ahora.date().isoformat()
    if estado.get("cuota", {}).get("fecha") != hoy:
        estado["cuota"] = {"fecha": hoy, "llamadas": 0, "notas": 0}

    items, errores = recolectar()
    publicadas_ids = {n["id"] for n in notas}
    nuevos = [x for x in items if x["id"] not in estado["vistos"] and x["id"] not in publicadas_ids
              and not any(parecidas(x["titulo"], n.get("original", "")) for n in notas[:80])]
    # los más recientes primero; tope por corrida (la primera solo mira las últimas 12 h)
    nuevos.sort(key=lambda x: x["fecha"], reverse=True)
    if primera:
        nuevos = [x for x in nuevos if dt.datetime.fromisoformat(x["fecha"]) >= ahora - dt.timedelta(hours=12)]
    nuevos = nuevos[:90]
    log(f"{len(items)} titulares recientes; {len(nuevos)} nuevos a evaluar; {len(estado['pendientes'])} pendientes")

    elegidos = list(estado["pendientes"])
    try:
        for k in range(0, len(nuevos), 30):
            lote = nuevos[k:k + 30]
            puntos = filtrar(lote, notas, estado)
            for i, x in enumerate(lote):
                p = puntos.get(i, {})
                estado["vistos"][x["id"]] = ahora.isoformat(timespec="minutes")
                x["puntaje"] = int(p.get("puntaje") or 0)
                x["categoria"] = p.get("categoria") if p.get("categoria") in CATEGORIAS else "Política económica"
                rep = p.get("repetida_de")
                x.setdefault("relacionados", [])
                if isinstance(rep, int) and 0 <= rep < i:  # la primera aparición se queda con los titulares hermanos
                    lote[rep].setdefault("relacionados", []).append(f"{x['titulo']} ({x['fuente']})")
                if x["puntaje"] >= UMBRAL and not p.get("ya_publicada") and not (isinstance(rep, int) and rep < i):
                    elegidos.append(x)
    except SinCuota as e:
        log(f"Filtro detenido: {e}")

    # más importantes primero; entre iguales, más recientes
    elegidos.sort(key=lambda x: (x.get("puntaje", 0), x["fecha"]), reverse=True)
    cupo = min(MAX_POR_CORRIDA if not primera else 6, MAX_NOTAS_DIA - estado["cuota"]["notas"])
    redactadas, pendientes = [], []
    for x in elegidos:
        if len(redactadas) >= cupo or any(parecidas(x["titulo"], r["original"]) for r in redactadas):
            if len(redactadas) >= cupo and x.get("puntaje", 0) >= UMBRAL:
                pendientes.append(x)
            continue
        try:
            n = redactar(x, x.get("relacionados", []), estado)
        except SinCuota as e:
            log(f"Redacción detenida: {e}")
            pendientes.append(x)
            cupo = len(redactadas)
            continue
        except Exception as e:
            log(f"No se pudo redactar '{x['titulo'][:60]}': {str(e)[:80]}")
            continue
        n.update({"id": x["id"], "categoria": x["categoria"], "puntaje": x["puntaje"], "fuente": x["fuente"],
                  "url": x["url"], "publicado": x["fecha"], "generado": ahora.isoformat(timespec="minutes"),
                  "original": x["titulo"]})
        redactadas.append(n)
        estado["cuota"]["notas"] += 1
        log(f"Nota ({x['puntaje']}): {n['titular']}")
    # pendientes: se reintentan en la próxima corrida mientras sigan siendo recientes
    limite = ahora - dt.timedelta(hours=VENTANA_H)
    estado["pendientes"] = [p for p in pendientes if dt.datetime.fromisoformat(p["fecha"]) >= limite][:15]

    avisos = 0
    if not primera:  # la primera corrida carga el histórico reciente sin bombardear el teléfono
        for n in sorted(redactadas, key=lambda n: n["publicado"]):
            avisos += avisar(n)

    notas = sorted(redactadas + notas, key=lambda n: n["publicado"], reverse=True)[:CONSERVAR]
    if redactadas or not NOTAS_F.exists():
        guardar_json(NOTAS_F, {"generado": ahora.isoformat(timespec="minutes"), "notas": notas})
    corte = (ahora - dt.timedelta(days=4)).isoformat()
    estado["vistos"] = {k: v for k, v in estado["vistos"].items() if v >= corte}
    estado["ultima"] = {"hora": ahora.isoformat(timespec="minutes"), "titulares": len(items), "nuevos": len(nuevos),
                        "redactadas": len(redactadas), "avisos": avisos, "fuentes_con_error": errores, "log": log_lineas[-30:]}
    guardar_json(ESTADO_F, estado)
    log(f"Listo: {len(redactadas)} nota(s) nueva(s), {avisos} aviso(s), llamadas IA hoy {estado['cuota']['llamadas']}")


if __name__ == "__main__":
    main()
