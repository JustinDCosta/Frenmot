// Text to speech with the browser's built-in voices.

import * as store from './store.js';

export const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
let voices = [];

function loadVoices() {
  if (!supported) return;
  voices = window.speechSynthesis.getVoices();
}
if (supported) {
  loadVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}

export function voicesFor(lang = 'fr') {
  return voices.filter((v) => v.lang?.toLowerCase().startsWith(lang));
}

const LANG_TAGS = { fr: 'fr-FR', es: 'es-ES', de: 'de-DE', it: 'it-IT', pt: 'pt-PT', ja: 'ja-JP', ko: 'ko-KR', zh: 'zh-CN', en: 'en-US' };

function pickVoice(lang, preferred) {
  const list = voicesFor(lang.slice(0, 2));
  if (preferred) {
    const v = list.find((x) => x.name === preferred);
    if (v) return v;
  }
  // Prefer a voice for France, then any local voice.
  return list.find((v) => v.lang === LANG_TAGS[lang]) || list.find((v) => v.localService) || list[0] || null;
}

export function speak(text, { lang = 'fr', rate } = {}) {
  if (!supported || !text) return false;
  const settings = store.get()?.settings?.speech || {};
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(String(text));
  const code = lang.length === 2 ? LANG_TAGS[lang] || lang : lang;
  u.lang = code;
  u.rate = rate ?? settings.rate ?? 0.9;
  const voice = pickVoice(code.slice(0, 2), lang === 'fr' ? settings.voice : '');
  if (voice) u.voice = voice;
  synth.speak(u);
  return true;
}

export function stop() {
  if (supported) window.speechSynthesis.cancel();
}

export function hasFrenchVoice() {
  return voicesFor('fr').length > 0;
}
