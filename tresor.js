// Verschlüsselt und entschlüsselt die Texte der Website mit dem Code aus dem
// QR-Code. Läuft im Browser und in den Werkzeugen (AES-256-GCM, PBKDF2).

const DURCHLAEUFE = 600_000;
const zuBytes = (text) => Uint8Array.from(atob(text), (z) => z.charCodeAt(0));
const zuText = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));

async function schluessel(code, salz) {
  const normal = code.toLowerCase().replace(/[^a-z0-9]/g, "");
  const basis = await crypto.subtle.importKey("raw", new TextEncoder().encode(normal), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salz, iterations: DURCHLAEUFE },
    basis, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

export async function verschluessle(inhalt, code) {
  const salz = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const daten = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, await schluessel(code, salz), new TextEncoder().encode(JSON.stringify(inhalt)),
  );
  return { salz: zuText(salz), iv: zuText(iv), daten: zuText(new Uint8Array(daten)) };
}

// Liefert null, wenn der Code nicht passt
export async function entschluessle(paket, code) {
  const key = await schluessel(code, zuBytes(paket.salz));
  try {
    const daten = await crypto.subtle.decrypt({ name: "AES-GCM", iv: zuBytes(paket.iv) }, key, zuBytes(paket.daten));
    return JSON.parse(new TextDecoder().decode(daten));
  } catch {
    return null;
  }
}
