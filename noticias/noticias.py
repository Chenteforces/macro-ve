"""Portal de noticias económicas de Venezuela (corre en GitHub Actions cada ~15 min).

1. Lee feeds RSS de medios económicos venezolanos y búsquedas de Google News.
2. Descarta lo ya visto y las repetidas (mismo titular normalizado o muy parecido).
3. La IA (Google Gemini, plan gratuito) puntúa en UNA consulta la importancia de los titulares nuevos.
4. Publica los titulares más importantes (hasta 5 por corrida) tal cual, con su medio y el enlace a la noticia
   original. No se redacta nada: la IA solo filtra y clasifica.
5. Guarda data/noticias.json (más reciente primero) y envía UN aviso al teléfono por corrida vía ntfy.

Variables de entorno: GEMINI_API_KEY (clave gratuita de aistudio.google.com), NTFY_TOPIC (opcional, avisos),
IA_MODELOS (opcional, modelos a usar separados por coma), IA_MAX_DIA (tope de consultas diarias, 200),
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
API_GEMINI = "https://generativelanguage.googleapis.com/v1beta"  # Google Gemini, plan gratuito

UMBRAL = 6              # puntaje mínimo (0-10) para publicar un titular
MAX_POR_CORRIDA = 5     # titulares publicados por corrida (los más importantes)
MAX_NOTAS_DIA = 120     # titulares por día (UTC)
MAX_LLAMADAS_DIA = int(os.environ.get("IA_MAX_DIA", "200"))  # tope propio de consultas a la IA por día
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


# ---------------------------------------------------------------- enlace real de Google Noticias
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


# ---------------------------------------------------------------- IA (Google Gemini)
class SinCuota(Exception):
    pass


_modelos = None


def modelos(clave):
    """Modelos Gemini 'flash' disponibles para la clave (los 'lite' primero: más cuota gratuita)."""
    global _modelos
    if _modelos is not None:
        return _modelos
    pedidos = [m.strip() for m in os.environ.get("IA_MODELOS", "").split(",") if m.strip()]
    hallados = []
    try:
        r = requests.get(f"{API_GEMINI}/models", params={"key": clave, "pageSize": 200}, timeout=30)
        for m in r.json().get("models", []):
            n = m["name"].split("/")[-1]
            if ("generateContent" in m.get("supportedGenerationMethods", []) and "flash" in n
                    and not re.search(r"image|tts|audio|live|embed|exp|preview|thinking|8b", n)):
                hallados.append(n)
    except Exception as e:
        log(f"No se pudo listar modelos: {str(e)[:80]}")

    def orden(n):
        ver = [float(x) for x in re.findall(r"(\d+(?:\.\d+)?)", n)[:1]] or [0]
        return (0 if "lite" in n else 1, -ver[0], "latest" in n)
    _modelos = list(dict.fromkeys(pedidos + sorted(hallados, key=orden)[:3] + ["gemini-flash-lite-latest", "gemini-flash-latest"]))
    log(f"Modelos IA: {', '.join(_modelos[:4])}")
    return _modelos


def ia(mensajes, estado, max_tokens=1500):
    clave = os.environ.get("GEMINI_API_KEY", "").strip()
    if not clave:
        raise SinCuota("falta GEMINI_API_KEY (secreto del repositorio)")
    if estado["cuota"]["llamadas"] >= MAX_LLAMADAS_DIA:
        raise SinCuota("tope diario propio alcanzado")
    for modelo in modelos(clave):
        formato = True
        for intento in range(3):
            estado["cuota"]["llamadas"] += 1
            cuerpo = {"model": modelo, "messages": mensajes, "temperature": 0.3, "max_tokens": max_tokens}
            if formato:
                cuerpo["response_format"] = {"type": "json_object"}
            r = requests.post(f"{API_GEMINI}/openai/chat/completions", timeout=180, json=cuerpo,
                              headers={"Authorization": f"Bearer {clave}", "Content-Type": "application/json"})
            if r.status_code == 429:
                if intento == 0:  # puede ser el límite por minuto: una espera y reintento
                    time.sleep(35)
                    continue
                log(f"Cuota de {modelo} agotada por ahora; se prueba el siguiente modelo")
                break
            if r.status_code == 400 and formato and "response_format" in r.text:
                formato = False
                continue
            if not r.ok:
                log(f"IA {modelo}: {r.status_code} {r.text[:150]}")
                break
            try:
                txt = r.json()["choices"][0]["message"]["content"]
            except Exception:
                log(f"IA {modelo}: respuesta inesperada {r.text[:120]!r}")
                break
            time.sleep(5)  # respeta el límite por minuto
            txt = re.sub(r"^```(?:json)?|```$", "", txt.strip()).strip()
            try:
                return json.loads(txt)
            except json.JSONDecodeError:
                m = re.search(r"\{.*\}", txt, re.S)
                if m:
                    try:
                        return json.loads(m.group(0))
                    except json.JSONDecodeError:
                        pass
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

def filtrar(candidatos, publicadas, estado):
    lista = "\n".join(f"[{i}] ({x['fuente']}) {x['titulo']}" + (f" — {x['resumen'][:160]}" if x['resumen'] else "")
                      for i, x in enumerate(candidatos))
    previas = "\n".join(f"- {n.get('original') or n['titular']}" for n in publicadas[:40]) or "(ninguna)"
    res = ia([{"role": "system", "content": SISTEMA_FILTRO},
              {"role": "user", "content": f"NOTAS YA PUBLICADAS:\n{previas}\n\nTITULARES NUEVOS:\n{lista}"}], estado, 5000)
    salida = {}
    for r in res.get("items", []):
        try:
            salida[int(r["i"])] = r
        except (KeyError, TypeError, ValueError):
            pass
    return salida


def enlace_directo(x):
    """Los enlaces de Google Noticias se cambian por el del medio (si falla, queda el de Google, que igual redirige)."""
    if "news.google.com" in x["url"]:
        try:
            x["url"] = url_real_gn(x["url"])
        except Exception:
            pass
    return x["url"]


# ---------------------------------------------------------------- avisos (ntfy)
EMOJI = {"Cambiario": "currency_exchange", "Precios": "shopping_cart", "Petróleo y energía": "oil_drum",
         "Finanzas y banca": "bank", "Fiscal": "classical_building", "Comercio exterior": "ship",
         "Política económica": "scroll", "Empresas e inversión": "factory", "Internacional": "globe_with_meridians"}


def avisar(nuevas):
    """UN solo aviso por corrida con los titulares nuevos (el más importante primero)."""
    topic = os.environ.get("NTFY_TOPIC", "").strip()
    if not nuevas or not topic or "--sin-avisos" in sys.argv:
        return False
    nuevas = sorted(nuevas, key=lambda n: n["puntaje"], reverse=True)
    top = nuevas[0]
    if len(nuevas) == 1:
        titulo, mensaje = top["titular"], f"{top['fuente']} · {top['categoria']}"
    else:
        titulo = f"{len(nuevas)} noticias económicas nuevas"
        mensaje = "\n".join(f"• {n['titular']} ({n['fuente']})" for n in nuevas)
    try:
        r = requests.post("https://ntfy.sh/", timeout=20, json={
            "topic": topic, "title": titulo[:200], "message": mensaje[:1500],
            "click": f"{APP_URL}#noticias/{top['id']}", "tags": [EMOJI.get(top["categoria"], "newspaper")],
            "priority": 4 if top["puntaje"] >= 9 else 3})
        return r.ok
    except Exception as e:
        log(f"Aviso no enviado: {str(e)[:80]}")
        return False


# ---------------------------------------------------------------- principal
def main():
    notas_doc = leer_json(NOTAS_F, {"notas": []})
    notas = notas_doc.get("notas", [])
    estado = leer_json(ESTADO_F, {})
    primera = not notas  # la primera carga no envía avisos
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
    nuevos = nuevos[:60]
    log(f"{len(items)} titulares recientes; {len(nuevos)} nuevos a evaluar; {len(estado['pendientes'])} pendientes")

    elegidos = list(estado["pendientes"])
    try:
        for k in range(0, len(nuevos), 60):  # una sola consulta de filtro por corrida
            lote = nuevos[k:k + 60]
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
                    lote[rep].setdefault("alternas", []).append({k2: x[k2] for k2 in ("titulo", "url", "fuente")})
                if x["puntaje"] >= UMBRAL and not p.get("ya_publicada") and not (isinstance(rep, int) and rep < i):
                    elegidos.append(x)
    except SinCuota as e:
        log(f"Filtro detenido: {e}")

    # más importantes primero; entre iguales, más recientes
    elegidos.sort(key=lambda x: (x.get("puntaje", 0), x["fecha"]), reverse=True)
    cupo = max(0, min(MAX_POR_CORRIDA if not primera else 10, MAX_NOTAS_DIA - estado["cuota"]["notas"]))
    lote, pendientes = [], []
    for x in elegidos:
        if any(parecidas(x["titulo"], y["titulo"]) for y in lote) or any(parecidas(x["titulo"], n.get("original", "")) for n in notas[:80]):
            continue
        (lote if len(lote) < cupo else pendientes).append(x)
    redactadas = []  # titulares publicados en esta corrida
    for x in lote:
        n = {"id": x["id"], "tipo": "titular", "titular": x["titulo"], "original": x["titulo"],
             "resumen": (x.get("resumen") or "")[:220], "categoria": x["categoria"], "puntaje": x["puntaje"],
             "fuente": x["fuente"], "url": enlace_directo(x), "publicado": x["fecha"],
             "generado": ahora.isoformat(timespec="minutes"),
             "otros": [r for r in x.get("relacionados", [])][:3]}
        redactadas.append(n)
        estado["cuota"]["notas"] += 1
        log(f"Titular ({x['puntaje']}): {x['titulo'][:90]}")
    # pendientes: se reintentan en la próxima corrida mientras sigan siendo recientes
    limite = ahora - dt.timedelta(hours=VENTANA_H)
    estado["pendientes"] = [p for p in pendientes if dt.datetime.fromisoformat(p["fecha"]) >= limite][:15]

    avisos = 0
    if not primera:  # la primera corrida carga el histórico reciente sin bombardear el teléfono
        avisos = int(avisar(redactadas))

    notas = sorted(redactadas + notas, key=lambda n: n["publicado"], reverse=True)[:CONSERVAR]
    if redactadas or not NOTAS_F.exists():
        guardar_json(NOTAS_F, {"generado": ahora.isoformat(timespec="minutes"), "notas": notas})
    corte = (ahora - dt.timedelta(days=4)).isoformat()
    estado["vistos"] = {k: v for k, v in estado["vistos"].items() if v >= corte}
    estado["ultima"] = {"hora": ahora.isoformat(timespec="minutes"), "titulares": len(items), "nuevos": len(nuevos),
                        "redactadas": len(redactadas), "avisos": avisos, "fuentes_con_error": errores, "log": log_lineas[-30:]}
    guardar_json(ESTADO_F, estado)
    log(f"Listo: {len(redactadas)} titular(es) nuevo(s), {avisos} aviso(s), llamadas IA hoy {estado['cuota']['llamadas']}")


if __name__ == "__main__":
    main()
