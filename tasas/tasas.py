"""Tasas en vivo para la app Macro VE (corre en GitHub Actions cada ~15 min; no necesita el PC).

- Binance P2P (USDT/VES) en cada corrida, vía la API pública de CriptoYa: compra (bid), venta (ask) y su promedio,
  que la app usa como dólar paralelo.
- Dólar oficial BCV hasta 3 veces al día (9:00, 17:00 y 21:00 hora de Caracas): página del BCV (trae la fecha valor,
  que suele ser el siguiente día hábil) y, si falla, ve.dolarapi.com.

Escribe data/tasas.json:
  {"binance": {"compra", "venta", "promedio", "hora"}, "binance_hist": [[hora, promedio], ...],
   "bcv": [{"fecha": fecha valor, "valor", "fuente", "consultado"}, ...] (más reciente primero),
   "bcv_ultima_consulta": hora, "log": [...]}
Uso local de prueba:  NOTICIAS_DIR=carpeta python tasas.py
"""
import datetime as dt
import json
import os
import re
import warnings
from pathlib import Path

import requests
from bs4 import BeautifulSoup

warnings.filterwarnings("ignore")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"
DATA = Path(os.environ.get("NOTICIAS_DIR", "data"))
TASAS_F = DATA / "tasas.json"
CCS = dt.timezone(dt.timedelta(hours=-4))       # Caracas, sin horario de verano
HORAS_BCV = (9, 17, 21)                          # consultas del BCV (hora de Caracas)
HIST_PUNTOS = 4 * 24 * 14                        # ~14 días de Binance cada 15 min
ahora = dt.datetime.now(dt.timezone.utc)
log_lineas = []


def log(msg):
    print(msg, flush=True)
    log_lineas.append(f"{dt.datetime.now(dt.timezone.utc):%H:%M:%S} {msg}")


def iso(d):
    return d.astimezone(CCS).isoformat(timespec="minutes")


def num(x):
    if x is None:
        return None
    if isinstance(x, (int, float)):
        return float(x)
    s = str(x).strip()
    s = s.replace(".", "").replace(",", ".") if "," in s else s
    try:
        return float(s)
    except ValueError:
        return None


# ---------------------------------------------------------------- Binance P2P
def binance(previo=None):
    r = requests.get("https://criptoya.com/api/binancep2p/USDT/VES/1", timeout=30,
                     headers={"Accept": "application/json", "User-Agent": UA})
    r.raise_for_status()
    j = r.json()
    compra, venta = num(j.get("bid")), num(j.get("ask"))
    if not (compra and venta and compra > 0 and venta > 0):
        raise ValueError(f"respuesta inválida: {r.text[:150]}")
    hora = dt.datetime.fromtimestamp(j["time"], dt.timezone.utc) if j.get("time") else ahora
    out = {"compra": round(compra, 2), "venta": round(venta, 2), "promedio": round((compra + venta) / 2, 4),
           "hora": iso(hora), "fuente": "Binance P2P vía CriptoYa"}
    # en el mercado la venta (ask) no queda por debajo de la compra (bid); si lo hace por más de 2 % es un anuncio
    # atípico: se usa solo la punta más cercana al último promedio válido
    if venta < compra * 0.98:
        ref = (previo or {}).get("promedio") or compra
        buena = min((compra, venta), key=lambda x: abs(x - ref))
        out.update(promedio=round(buena, 4), atipico=True)
        log(f"Binance: puntas invertidas (compra {compra}, venta {venta}); se usa {buena}")
    return out


# ---------------------------------------------------------------- BCV
def bcv_pagina():
    r = requests.get("https://www.bcv.org.ve/", headers={"User-Agent": UA}, timeout=45, verify=False)
    r.raise_for_status()
    s = BeautifulSoup(r.text, "lxml")
    v = num(s.select_one("#dolar strong").get_text(strip=True))
    f = s.select_one("span.date-display-single")
    fecha = (f.get("content") or "")[:10] if f else ""
    if not (v and re.match(r"\d{4}-\d{2}-\d{2}$", fecha)):
        raise ValueError("no se encontró el dólar o la fecha valor en la página")
    return {"fecha": fecha, "valor": round(v, 4), "fuente": "bcv.org.ve"}


def bcv_dolarapi():
    r = requests.get("https://ve.dolarapi.com/v1/dolares/oficial", timeout=30,
                     headers={"Accept": "application/json", "User-Agent": UA})
    r.raise_for_status()
    j = r.json()
    v = num(j.get("promedio")) or num(j.get("venta")) or num(j.get("compra"))
    fecha = str(j.get("fechaActualizacion") or "")[:10]
    if not (v and re.match(r"\d{4}-\d{2}-\d{2}$", fecha)):
        raise ValueError(f"respuesta inválida: {r.text[:150]}")
    return {"fecha": fecha, "valor": round(v, 4), "fuente": "ve.dolarapi.com"}


def toca_bcv(ultima):
    """True si ya pasó una hora de consulta (9, 17 o 21 de Caracas) desde la última consulta exitosa."""
    ccs = ahora.astimezone(CCS)
    franjas = [ccs.replace(hour=h, minute=0, second=0, microsecond=0) for h in HORAS_BCV]
    franjas = [f for f in franjas if f <= ccs] or [(ccs - dt.timedelta(days=1)).replace(hour=HORAS_BCV[-1], minute=0, second=0, microsecond=0)]
    if not ultima:
        return True
    return dt.datetime.fromisoformat(ultima) < franjas[-1]


def main():
    try:
        doc = json.loads(TASAS_F.read_text(encoding="utf-8"))
    except Exception:
        doc = {}
    doc.setdefault("binance_hist", [])
    doc.setdefault("bcv", [])

    try:
        b = binance(doc.get("binance"))
        doc["binance"] = b
        if not doc["binance_hist"] or doc["binance_hist"][-1][0] != b["hora"]:
            doc["binance_hist"].append([b["hora"], b["promedio"]])
        doc["binance_hist"] = doc["binance_hist"][-HIST_PUNTOS:]
        log(f"Binance P2P: compra {b['compra']} · venta {b['venta']} · promedio {b['promedio']}")
    except Exception as e:
        log(f"Binance P2P no disponible: {str(e)[:120]}")

    if toca_bcv(doc.get("bcv_ultima_consulta")) or "--bcv" in os.sys.argv:
        # se consultan ambas fuentes: la página del BCV suele traer ya la tasa del siguiente día hábil y la API la
        # vigente; con las dos queda la tasa de hoy y la próxima. Si difieren en una misma fecha, manda el BCV.
        ok = False
        for fn in (bcv_dolarapi, bcv_pagina):
            try:
                dato = fn()
            except Exception as e:
                log(f"BCV ({fn.__name__}) falló: {str(e)[:120]}")
                continue
            ok = True
            dato["consultado"] = iso(ahora)
            doc["bcv"] = [x for x in doc["bcv"] if x["fecha"] != dato["fecha"]] + [dato]
            log(f"BCV: {dato['valor']} con fecha valor {dato['fecha']} ({dato['fuente']})")
        if ok:
            doc["bcv"] = sorted(doc["bcv"], key=lambda x: x["fecha"], reverse=True)[:30]
            doc["bcv_ultima_consulta"] = iso(ahora)
    else:
        log("BCV: no toca consultar en esta corrida")

    doc["generado"] = iso(ahora)
    doc["log"] = log_lineas[-10:]
    DATA.mkdir(parents=True, exist_ok=True)
    tmp = TASAS_F.with_suffix(".tmp")
    tmp.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, TASAS_F)


if __name__ == "__main__":
    main()
