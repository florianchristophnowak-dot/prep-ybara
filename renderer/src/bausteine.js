/* ============================================================
   Unterrichtsbausteine

   Eine gelungene Phase lässt sich mit einem Klick aufheben und in einer
   späteren Stunde wieder einsetzen – ein Einstieg, eine Methode, eine
   Sicherungsform. Gespeichert wird die Phase selbst, ohne ihre Kennung
   und ohne Herkunftsangaben; beim Einsetzen entsteht eine ganz normale
   Phase mit neuen Kennungen. Danach verhält sie sich wie jede andere.

   Die Bausteine gehören keinem Schuljahr: sie liegen in db.bausteine
   neben der Vorlagenbibliothek und bleiben beim Schuljahreswechsel.
   ============================================================ */

import { NEUE_PHASENFELDER } from './planung.js';

function text(x){ return String(x ?? '').trim(); }
function ohneHtml(s){ return String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(); }
function standardId(){ return `b-${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 8)}`; }

const TEXTFELDER = ['title', 'socialForm', 'content', 'materialsMedia', 'remarks', ...NEUE_PHASENFELDER];

function nurPhasenfelder(raw){
  const p = (raw && typeof raw === 'object') ? raw : {};
  const out = { duration: Math.max(1, Math.round(Number(p.duration) || 5)) };
  for (const k of TEXTFELDER) out[k] = String(p[k] ?? '');
  out.scaffolds = Array.isArray(p.scaffolds) ? p.scaffolds.map(sc => ({ ...sc })) : [];
  return out;
}

export function normalisiereBaustein(raw){
  const o = (raw && typeof raw === 'object') ? raw : null;
  if (!o) return null;
  const phase = nurPhasenfelder(o.phase);
  const titel = text(o.titel) || text(phase.title);
  if (!titel) return null;
  return {
    id: text(o.id) || standardId(),
    titel,
    fach: text(o.fach),
    gespeichertAm: text(o.gespeichertAm),
    phase,
  };
}

export function normalisiereBausteine(raw){
  const seen = new Set();
  const out = [];
  for (const b of (Array.isArray(raw) ? raw : []).map(normalisiereBaustein)) {
    if (!b || seen.has(b.id)) continue;
    seen.add(b.id);
    out.push(b);
  }
  return out;
}

/* Aus einer Phase der Planung einen Baustein machen. */
export function bausteinAusPhase(phase, { fach = '', neueId = standardId } = {}){
  return normalisiereBaustein({
    id: neueId(),
    titel: text(phase?.title) || 'Baustein',
    fach,
    gespeichertAm: new Date().toISOString(),
    phase,
  });
}

/* Aus einem Baustein eine neue Phase – mit eigenen Kennungen. */
export function phaseAusBaustein(baustein, neueId = standardId){
  const b = normalisiereBaustein(baustein);
  if (!b) return null;
  return {
    ...b.phase,
    id: neueId(),
    scaffolds: b.phase.scaffolds.map(sc => ({ ...sc, id: neueId() })),
  };
}

/* Suchen: jedes Wort muss irgendwo vorkommen – im Titel, in der
   Sozialform, im Ablauf oder in der Dauer ("10 min"). Bausteine des
   eigenen Fachs stehen vorn, darin die neuesten zuerst. */
export function filtereBausteine(liste, suche = '', fach = ''){
  const woerter = text(suche).toLowerCase().split(/\s+/).filter(Boolean);
  const eigenesFach = text(fach).toLowerCase();
  return normalisiereBausteine(liste)
    .filter((b)=>{
      if (!woerter.length) return true;
      const heu = [
        b.titel, b.fach, b.phase.socialForm, ohneHtml(b.phase.content),
        ohneHtml(b.phase.materialsMedia), `${b.phase.duration} min`,
      ].join(' ').toLowerCase();
      return woerter.every(w => heu.includes(w));
    })
    .sort((a, b)=>{
      const fa = eigenesFach && a.fach.toLowerCase() === eigenesFach ? 0 : 1;
      const fb = eigenesFach && b.fach.toLowerCase() === eigenesFach ? 0 : 1;
      return fa - fb || b.gespeichertAm.localeCompare(a.gespeichertAm);
    });
}

export function bausteinVorschau(baustein, laenge = 140){
  const t = ohneHtml(baustein?.phase?.content);
  return t.length > laenge ? `${t.slice(0, laenge - 1)}…` : t;
}
