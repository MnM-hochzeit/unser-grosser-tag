import config from "./config.js";
import { entschluessle } from "./tresor.js";
import { holeAdresse, ladeHoch, UploadFehler } from "./upload.js";

const $ = (id) => document.getElementById(id);
const GLEICHZEITIG = 2;
const VORSCHAU = 10; // so viele Bilder zeigt die Liste, der Rest ist eingeklappt
const eingerichtet = !config.workerAdresse.includes("DEIN-NAME");

/* ---------- Inhalte ---------- */

const neu = (art, eigenschaften) => Object.assign(document.createElement(art), eigenschaften);
const schmuck = (datei, klasse) => neu("img", { src: `bilder/${datei}`, alt: "", className: klasse });

// Zeilen wie auf der Einladung: "\n" trennt die Zeilen, *Sternchen* setzen fett
function zeilen(text = "") {
  return text.split("\n").flatMap((zeile, nr) => {
    const span = neu("span", { className: "zeile" });
    zeile.split("*").forEach((teil, i) => {
      if (teil) span.append(i % 2 ? neu("strong", { textContent: teil }) : teil);
    });
    return nr ? [" ", span] : [span];
  });
}

function absatz(text, klasse = "text") {
  const p = neu("p", { className: klasse });
  p.append(...zeilen(text));
  return p;
}

function zeigeInhalt(inhalt) {
  document.title = inhalt.titel;
  // Titelseite: Zeichnung in pt der Einladung, das Motto steht auf den Grundlinien 115 und 134,35
  $("motto").replaceChildren(...(inhalt.motto ?? "").split("\n").map((zeile, nr) => {
    const tspan = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
    tspan.setAttribute("x", 177.13);
    tspan.setAttribute("y", 115 + 19.35 * nr);
    tspan.textContent = zeile;
    return tspan;
  }));
  $("namenszug").setAttribute("href", inhalt.namenszug);
  $("datum").textContent = inhalt.datum;
  $("titelbild").setAttribute("aria-label", `${inhalt.titel}, ${inhalt.datum}`);
  $("danke-text").replaceChildren(...zeilen(inhalt.danke));
  Object.assign($("unterschrift"), { src: inhalt.namenszug, alt: inhalt.titel });
  $("spruch").replaceChildren(...zeilen(inhalt.fotos));
  $("bald").replaceChildren(...zeilen((inhalt.fotosBald ?? "").replace("{tag}", (inhalt.fotosAb ?? "").split(" ")[0])));
  ab = { fotos: zeitpunkt(inhalt.fotosAb), danke: zeitpunkt(inhalt.dankeAb) };
  $("einladung").replaceChildren(...zeilen(inhalt.einladung));

  $("ablauf").replaceChildren();
  for (const punkt of inhalt.ablauf) {
    const li = document.createElement("li");
    const bild = neu("img", { src: `bilder/${punkt.bild}.webp`, alt: "", width: 181, height: 171 });
    const zeit = neu("time", { textContent: punkt.zeit });
    const text = neu("div", { className: "was" });
    text.append(...zeilen(punkt.text));
    if (punkt.karte) {
      text.append(neu("a", {
        href: punkt.karte.startsWith("https://")
          ? punkt.karte
          : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(punkt.karte)}`,
        target: "_blank",
        rel: "noopener",
        textContent: "Karte öffnen",
      }));
    }
    li.append(bild, zeit, text);
    $("ablauf").append(li);
  }

  // Zwischen den Absätzen das Zweiglein, vor der letzten Zeile das Herz
  $("details").replaceChildren(
    ...inhalt.details.flatMap((text, nr) => (nr ? [schmuck("zweiglein.webp", "zweiglein"), absatz(text)] : [absatz(text)])),
    schmuck("herz.png", "herz"),
    absatz(inhalt.absage, "text klein"),
  );

  $("tor").hidden = true;
  $("titel").hidden = false;
  document.querySelector("main").hidden = false;
}
$("zu-fotos").addEventListener("click", () => {
  $("fotos").scrollIntoView();
  $("fotos-titel").focus({ preventScroll: true });
});

/* ---------- Phasen: vorher (noch kein Upload) | fest | danke ---------- */

let testlauf = false; // Upload zum Testen vorzeitig offen?
try { testlauf = sessionStorage.getItem("testlauf") === "ja"; } catch { /* gesperrter Speicher */ }
let ab = null; // { fotos, danke }: Umschaltzeiten aus dem Inhalt, sobald die Seite offen ist
const wien = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Vienna", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

// "24.12.2030 04:00" oder "2030-12-24T04:00" wird zu "2030-12-24T04:00": so lassen sich Zeitpunkte als Text vergleichen
function zeitpunkt(text = "", uhrzeit = "00:00") {
  const t = /^(?:(\d{4})-(\d\d?)-(\d\d?)|(\d\d?)\.(\d\d?)\.(\d{4}))(?:[T ]+(\d\d?):(\d\d))?$/.exec(text.trim());
  if (!t) return "";
  const zwei = (zahl) => zahl.padStart(2, "0");
  return `${t[1] ?? t[6]}-${zwei(t[2] ?? t[5])}-${zwei(t[3] ?? t[4])}T${t[7] ? `${zwei(t[7])}:${t[8]}` : uhrzeit}`;
}

// Zeit in Österreich, egal wie das Handy eingestellt ist. Vorschau: #code=…&tag=2030-12-24 (ohne Uhrzeit: Mittag)
function jetzt() {
  const probe = zeitpunkt(new URLSearchParams(location.hash.slice(1)).get("tag") ?? "", "12:00");
  if (probe) return probe;
  const t = Object.fromEntries(wien.formatToParts(new Date()).map((teil) => [teil.type, teil.value]));
  return `${t.year}-${t.month}-${t.day}T${t.hour}:${t.minute}`;
}

// Läuft beim Öffnen, bei jeder Rückkehr zur Seite und jede Minute. Der Upload samt Liste bleibt dabei unberührt.
function zeigePhase() {
  if (!ab) return;
  const zeit = jetzt();
  const phase = zeit < ab.fotos && !testlauf ? "vorher" : ab.danke && zeit >= ab.danke ? "danke" : "fest";
  if (document.body.dataset.phase === phase) return;
  const halt = $("stand").hidden ? $("fotos") : $("stand"); // bleibt beim Umschalten an seiner Stelle im Bild
  const oben = halt.getBoundingClientRect().top;
  document.body.dataset.phase = phase;
  $("zu-fotos").hidden = phase === "vorher";
  $("bald").hidden = phase !== "vorher";
  $("upload").hidden = phase === "vorher" || !eingerichtet;
  if (!eingerichtet) hinweis(phase === "vorher" ? "" : "Der Foto-Upload wird gerade noch eingerichtet. Schaut bald wieder vorbei.");
  $("ablauf-karte").hidden = $("details-karte").hidden = $("vorne").hidden = phase === "danke";
  $("danke").hidden = phase !== "danke";
  if (scrollY) scrollBy({ top: halt.getBoundingClientRect().top - oben, behavior: "instant" });
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) zeigePhase(); });

// Zum Testen: dreimal auf das Herz in der Fotos-Karte tippen öffnet den Upload vorzeitig, bis der Tab geschlossen wird.
// Noch einmal dreimal tippen sperrt ihn wieder.
let herzTipps = [];
$("testherz").addEventListener("click", () => {
  const zeit = Date.now();
  herzTipps = [...herzTipps.filter((t) => zeit - t < 1500), zeit];
  if (herzTipps.length < 3) return;
  herzTipps = [];
  testlauf = !testlauf;
  try { sessionStorage.setItem("testlauf", testlauf ? "ja" : ""); } catch { /* gilt dann bis zum Neuladen */ }
  zeigePhase();
});
setInterval(zeigePhase, 60_000);

/* ---------- Gespeicherte Angaben (privates Surfen kann das sperren) ---------- */

const merker = {
  lies(name) {
    try { return localStorage.getItem(name) ?? ""; } catch { return ""; }
  },
  setze(name, wert) {
    try { localStorage.setItem(name, wert); } catch { /* dann eben nur bis zum Schließen */ }
  },
};

/* ---------- Einlass: Der Code entschlüsselt die Seite ---------- */

let code = "";

function hinweis(text) {
  $("hinweis").textContent = text;
  $("hinweis").hidden = !text;
}

function frageCode(text) {
  $("tor-text").textContent = text;
  $("code-formular").hidden = false;
}

async function oeffne(versuch) {
  $("code-formular").hidden = true;
  $("tor-text").textContent = "Einen Moment …";
  let inhalt;
  try {
    const antwort = await fetch("inhalt.json", { cache: "no-cache" });
    if (!antwort.ok) throw new Error(antwort.status);
    inhalt = await entschluessle(await antwort.json(), versuch);
  } catch {
    return frageCode("Die Seite konnte nicht geladen werden. Prüft eure Verbindung und versucht es noch einmal.");
  }
  if (!inhalt) {
    if (merker.lies("upload-code") === versuch) merker.setze("upload-code", "");
    return frageCode("Der Code stimmt nicht. Scannt den QR-\u2060Code noch einmal oder tippt den Code ein.");
  }
  code = versuch;
  merker.setze("upload-code", code);
  zeigeInhalt(inhalt);
  zeigePhase();
}

function leseCode() {
  if (code) return zeigePhase(); // schon offen: höchstens der Vorschau-Tag hat sich geändert
  const versuch = new URLSearchParams(location.hash.slice(1)).get("code") || merker.lies("upload-code");
  if (versuch) oeffne(versuch);
  else frageCode("Diese Seite ist nur für unsere Gäste. Scannt den QR-\u2060Code auf eurer Einladung oder tippt den Code ein.");
}

$("code-formular").addEventListener("submit", (e) => {
  e.preventDefault();
  const versuch = $("code").value.trim();
  if (versuch) oeffne(versuch);
});
addEventListener("hashchange", leseCode);

$("gast").value = merker.lies("gast");
$("gast").addEventListener("change", () => merker.setze("gast", $("gast").value.trim()));

/* ---------- Warteschlange ---------- */

const eintraege = []; // { datei, li, text, anteil, stand: wartet | laeuft | fertig | fehler | abgelehnt }
let aktiv = 0;
let gestoppt = false; // Code falsch oder Speicher voll
let sperre = null;
let alleZeigen = false;
let zeichnet = false;

$("auswaehlen").addEventListener("click", () => $("dateien").click());
$("dateien").addEventListener("change", () => {
  const bekannt = new Set(eintraege.map((e) => schluessel(e.datei)));
  const neue = [];
  for (const datei of $("dateien").files) {
    if (bekannt.has(schluessel(datei))) continue;
    bekannt.add(schluessel(datei));
    neue.push(legeAn(datei));
  }
  $("dateien").value = "";
  if (!neue.length) return;
  gestoppt = false;
  hinweis("");
  starte();
});
$("nochmal").addEventListener("click", wiederhole);
$("mehr").addEventListener("click", () => {
  alleZeigen = !alleZeigen;
  zeigeListe();
  if (!alleZeigen) $("stand").scrollIntoView({ block: "center" });
});

function schluessel(datei) {
  return `${datei.name}|${datei.size}|${datei.lastModified}`;
}

function legeAn(datei) {
  const li = document.createElement("li");
  const bild = Object.assign(document.createElement("div"), { className: "bild" });
  bild.append(Object.assign(document.createElement("span"), { textContent: datei.name }));
  const text = Object.assign(document.createElement("div"), { textContent: "Wartet" });
  li.append(bild, text);
  $("abzuege").append(li);
  const eintrag = { datei, li, bild, text, anteil: 0, stand: "wartet" };
  eintraege.push(eintrag);
  return eintrag;
}

// Eingeklappt: höchstens VORSCHAU Bilder, Dateien mit Problemen zuerst
function zeigeListe() {
  const problem = (e) => e.stand === "fehler" || e.stand === "abgelehnt";
  const vorne = [...eintraege.filter(problem), ...eintraege.filter((e) => !problem(e))];
  const sichtbar = new Set(alleZeigen ? eintraege : vorne.slice(0, VORSCHAU));
  for (const e of eintraege) e.li.hidden = !sichtbar.has(e);
  const rest = eintraege.length - VORSCHAU;
  $("mehr").hidden = rest <= 0;
  $("mehr").textContent = alleZeigen ? "Weniger anzeigen" : `${rest} weitere anzeigen`;
  $("mehr").setAttribute("aria-expanded", alleZeigen);
  zeichneVorschauen();
}

// Nur sichtbare Bilder, nacheinander und klein, damit auch ältere Handys genug Speicher haben
async function zeichneVorschauen() {
  if (zeichnet) return;
  zeichnet = true;
  for (let e; (e = eintraege.find((x) => !x.gezeichnet && !x.li.hidden)); ) {
    e.gezeichnet = true;
    const { datei, bild } = e;
    if (!datei.type.startsWith("image/")) continue;
    try {
      const klein = await createImageBitmap(datei, { resizeWidth: 260, resizeQuality: "medium" });
      const canvas = Object.assign(document.createElement("canvas"), { width: klein.width, height: klein.height });
      canvas.getContext("2d").drawImage(klein, 0, 0);
      klein.close();
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", datei.name);
      bild.replaceChildren(canvas);
    } catch { /* Format ohne Vorschau: Dateiname bleibt stehen */ }
  }
  zeichnet = false;
}

function setze(eintrag, stand, text) {
  eintrag.stand = stand;
  eintrag.text.textContent = text;
  eintrag.li.classList.toggle("fehler", stand === "fehler" || stand === "abgelehnt");
  zeigeStand();
}

function fortschritt(eintrag, anteil) {
  eintrag.anteil = anteil;
  eintrag.li.style.setProperty("--fertig", anteil);
  if (eintrag.stand === "laeuft") eintrag.text.textContent = `${Math.floor(anteil * 100)} %`;
  zeigeBalken();
}

function wiederhole() {
  gestoppt = false;
  hinweis("");
  for (const e of eintraege) {
    if (e.stand !== "fehler") continue;
    fortschritt(e, 0);
    setze(e, "wartet", "Wartet");
  }
  starte();
}

function starte() {
  while (!gestoppt && aktiv < GLEICHZEITIG) {
    const eintrag = eintraege.find((e) => e.stand === "wartet");
    if (!eintrag) break;
    aktiv++;
    bearbeite(eintrag).finally(() => {
      aktiv--;
      starte();
      zeigeStand();
    });
  }
  bildschirmAnlassen();
  zeigeStand();
}

async function bearbeite(eintrag) {
  const { datei } = eintrag;
  setze(eintrag, "laeuft", "0 %");
  try {
    if (!datei.size) throw new UploadFehler("datei", "Die Datei ist leer.");
    await ladeHoch(
      datei,
      () => holeAdresse(config.workerAdresse, {
        code, gast: $("gast").value.trim(), name: datei.name, typ: datei.type, groesse: datei.size,
      }),
      (anteil) => fortschritt(eintrag, anteil),
    );
    setze(eintrag, "fertig", "Fertig");
  } catch (e) {
    const art = e instanceof UploadFehler ? e.art : "netz";
    if (art === "datei") return setze(eintrag, "abgelehnt", e.message);
    setze(eintrag, "fehler", "Nicht hochgeladen");
    if (art === "netz") return;
    // Betrifft alle Dateien: anhalten statt jede einzeln scheitern lassen
    gestoppt = true;
    for (const rest of eintraege) if (rest.stand === "wartet") setze(rest, "fehler", "Nicht hochgeladen");
    if (art === "code") {
      hinweis("Der Upload nimmt euren Code gerade nicht an. Gebt dem Brautpaar Bescheid und versucht es später noch einmal.");
    } else if (art === "voll") {
      hinweis("Der Speicher ist voll. Gebt dem Brautpaar Bescheid und versucht es später noch einmal.");
    } else {
      hinweis(e.message);
    }
  }
}

/* ---------- Anzeige ---------- */

const zaehle = (...staende) => eintraege.filter((e) => staende.includes(e.stand)).length;
const unterwegs = () => zaehle("wartet", "laeuft") > 0;
const mehrzahl = (n) => (n === 1 ? "1 Datei" : `${n} Dateien`);

function zeigeBalken() {
  const zaehlt = eintraege.filter((e) => e.stand !== "abgelehnt");
  const gesamt = zaehlt.reduce((s, e) => s + e.datei.size, 0);
  $("stand-balken").value = gesamt ? zaehlt.reduce((s, e) => s + e.datei.size * e.anteil, 0) / gesamt : 0;
}

function zeigeStand() {
  if (!eintraege.length) return;
  const fertig = zaehle("fertig");
  const fehler = zaehle("fehler");
  const abgelehnt = zaehle("abgelehnt");
  const teile = [];
  if (unterwegs()) teile.push(`${fertig} von ${mehrzahl(eintraege.length)} hochgeladen`);
  else {
    if (fertig) teile.push(`${mehrzahl(fertig)} hochgeladen. Danke!`);
    if (fehler) teile.push(`${mehrzahl(fehler)} noch nicht hochgeladen.`);
    if (abgelehnt) teile.push(`${mehrzahl(abgelehnt)} nicht möglich.`);
  }
  const text = teile.join(" ");
  if ($("stand-text").textContent !== text) $("stand-text").textContent = text;
  $("stand").hidden = false;
  $("offen-lassen").hidden = !unterwegs();
  $("nochmal").hidden = unterwegs() || !fehler;
  $("nochmal").textContent = `${mehrzahl(fehler)} noch einmal versuchen`;
  zeigeListe();
  zeigeBalken();
}

// Verhindert, dass das Handy beim Hochladen einschläft (falls unterstützt)
async function bildschirmAnlassen() {
  try {
    if (unterwegs() && document.visibilityState === "visible" && (!sperre || sperre.released)) {
      sperre = await navigator.wakeLock?.request("screen");
    }
    if (!unterwegs()) await sperre?.release();
  } catch { /* nicht unterstützt oder Akku schwach */ }
}
document.addEventListener("visibilitychange", bildschirmAnlassen);
addEventListener("beforeunload", (e) => { if (unterwegs()) e.preventDefault(); });

leseCode();
