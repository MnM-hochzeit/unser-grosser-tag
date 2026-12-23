// Lädt eine Datei in Teilen zu Google Drive hoch und setzt nach
// Verbindungsabbrüchen dort fort, wo Google aufgehört hat.

const STUECK = 8 * 1024 * 1024; // muss ein Vielfaches von 256 KiB sein
const STILLSTAND_MS = 60_000;
const MAX_FEHLER = 8;

export class UploadFehler extends Error {
  // art: "code" | "voll" | "datei" | "einrichtung" | "netz"
  constructor(art, text) {
    super(text);
    this.art = art;
  }
}

const warten = (ms) => new Promise((r) => setTimeout(r, ms));

async function pause(fehler) {
  if (navigator.onLine === false) {
    await Promise.race([new Promise((r) => addEventListener("online", r, { once: true })), warten(30_000)]);
  }
  await warten(Math.min(1000 * 2 ** (fehler - 1), 20_000));
}

export async function holeAdresse(workerAdresse, angaben) {
  let antwort;
  try {
    antwort = await fetch(new URL("/upload", workerAdresse), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(angaben),
    });
  } catch {
    throw new UploadFehler("netz", "Keine Verbindung.");
  }
  const daten = await antwort.json().catch(() => ({}));
  if (antwort.ok && daten.adresse) return daten.adresse;
  const art = { 401: "code", 403: "einrichtung", 400: "datei", 413: "datei", 415: "datei", 507: "voll" }[antwort.status] ?? "netz";
  throw new UploadFehler(art, daten.fehler ?? "Der Upload ist gerade nicht erreichbar.");
}

// status 0 = Verbindung abgebrochen
function sende(adresse, inhalt, bereich, fortschritt) {
  return new Promise((fertig) => {
    const xhr = new XMLHttpRequest();
    let uhr;
    const wachhalten = () => {
      clearTimeout(uhr);
      uhr = setTimeout(() => xhr.abort(), STILLSTAND_MS);
    };
    xhr.open("PUT", adresse);
    xhr.setRequestHeader("Content-Range", bereich);
    xhr.upload.onprogress = (e) => {
      wachhalten();
      fortschritt?.(e.loaded);
    };
    xhr.onloadend = () => {
      clearTimeout(uhr);
      fertig({
        status: xhr.status,
        range: xhr.status === 308 ? xhr.getResponseHeader("Range") : null,
        text: xhr.responseText,
      });
    };
    wachhalten();
    xhr.send(inhalt);
  });
}

function pruefeErgebnis(antwort, datei) {
  let groesse;
  try {
    groesse = JSON.parse(antwort.text).size;
  } catch {
    return; // Google meldet Erfolg, nur ohne lesbare Details
  }
  if (groesse !== undefined && Number(groesse) !== datei.size) {
    throw new UploadFehler("datei", "Die Datei kam unvollständig an.");
  }
}

export async function ladeHoch(datei, neueAdresse, melde) {
  let adresse = null;
  let position = 0;
  let nachfragen = false; // nach einem Abbruch zuerst fragen, was angekommen ist
  let fehler = 0;

  for (;;) {
    let antwort;
    let ende = position;
    try {
      if (!adresse) {
        adresse = await neueAdresse();
        position = 0;
        nachfragen = false;
      }
      if (nachfragen) {
        antwort = await sende(adresse, null, `bytes */${datei.size}`);
      } else {
        ende = Math.min(position + STUECK, datei.size);
        antwort = await sende(
          adresse,
          datei.slice(position, ende),
          `bytes ${position}-${ende - 1}/${datei.size}`,
          (gesendet) => melde(Math.min((position + gesendet) / datei.size, 1)),
        );
      }
    } catch (e) {
      if (!(e instanceof UploadFehler) || e.art !== "netz") throw e;
      antwort = { status: 0 };
    }

    if (antwort.status === 200 || antwort.status === 201) {
      pruefeErgebnis(antwort, datei);
      melde(1);
      return;
    }

    if (antwort.status === 308) {
      const bis = antwort.range?.match(/(\d+)$/);
      const neu = bis ? Number(bis[1]) + 1 : nachfragen ? null : ende;
      if (neu === null) {
        // Unbekannter Stand: sicherheitshalber von vorne beginnen
        adresse = null;
      } else {
        if (neu > position) fehler = 0;
        else fehler++;
        position = neu;
        nachfragen = false;
        if (fehler === 0) continue;
      }
    } else if (antwort.status === 403 && /storageQuotaExceeded/.test(antwort.text)) {
      throw new UploadFehler("voll", "Der Speicher ist voll.");
    } else if (antwort.status === 0 || antwort.status === 408 || antwort.status === 429 || antwort.status >= 500) {
      nachfragen = adresse !== null;
    } else {
      adresse = null; // Upload-Adresse ungültig oder abgelaufen
    }

    if (++fehler > MAX_FEHLER) throw new UploadFehler("netz", "Die Verbindung ist zu oft abgebrochen.");
    await pause(fehler);
  }
}
