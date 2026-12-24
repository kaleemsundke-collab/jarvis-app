import React, { useEffect, useRef, useState } from 'react';
import { AppState, Linking, PermissionsAndroid, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { WebView } from 'react-native-webview';
import * as Speech from 'expo-speech';
import { useKeepAwake } from 'expo-keep-awake';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import Native from './modules/jarvis-native';
import * as Contacts from 'expo-contacts';
import * as Battery from 'expo-battery';
import * as Calendar from 'expo-calendar';

const HOME = 'https://jarvis-kaleem.vercel.app';

// Friendly name -> Android package. Opened with a launcher intent, no tap needed.
const APPS = {
  whatsapp: 'com.whatsapp', youtube: 'com.google.android.youtube', chrome: 'com.android.chrome',
  gmail: 'com.google.android.gm', maps: 'com.google.android.apps.maps', camera: 'com.android.camera',
  instagram: 'com.instagram.android', spotify: 'com.spotify.music', telegram: 'org.telegram.messenger',
  facebook: 'com.facebook.katana', photos: 'com.google.android.apps.photos', calendar: 'com.google.android.calendar',
  clock: 'com.google.android.deskclock', calculator: 'com.google.android.calculator', settings: 'com.android.settings',
  playstore: 'com.android.vending', 'play store': 'com.android.vending', phonepe: 'com.phonepe.app',
  'google pay': 'com.google.android.apps.nbu.paisa.user', paytm: 'net.one97.paytm', drive: 'com.google.android.apps.docs',
  twitter: 'com.twitter.android', x: 'com.twitter.android', snapchat: 'com.snapchat.android', netflix: 'com.netflix.mediaclient',
};

function launch(pkg) {
  return Linking.openURL('intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=' + pkg + ';end');
}

const WAKE = /\b(jarvis|jarvish|jervis|travis|service|ultron|edith|(?:hey|ok|okay)\s+friday)\b/i;
const AGENT_WAKE = /^(ultron|edith|(?:hey|ok|okay)\s+friday)$/i;
let beepMuted = false;
let wakeActive = false;
let followUntil = 0; // hands-free: after Jarvis speaks, accept a reply for a few seconds without the wake word
const beep = (mute) => { if (beepMuted === mute) return; beepMuted = mute; try { Native && Native.muteBeep(mute); } catch (e) { /* ignore */ } };
// The recogniser plays a "ding" every time it restarts. Mute the music stream while only listening, unmute to speak.
const say = (t) => {
  if (beepMuted) beep(false);
  const back = () => { if (wakeActive) { followUntil = Date.now() + 7000; setTimeout(() => beep(true), 400); } };
  Speech.speak(t, { language: 'en-GB', pitch: 0.8, rate: 0.95, onDone: back, onStopped: back, onError: back });
};
let audioHold = false; // website audio (ElevenLabs) is playing, keep the music stream unmuted
let curSay = null; // id of the website utterance currently being spoken natively
let enVoice; // cached British male voice identifier (null = use the default)
let enVoiceF; // cached female British voice for EDITH and FRIDAY
const pickFemaleVoice = async () => {
  if (enVoiceF !== undefined) return enVoiceF;
  enVoiceF = null;
  try {
    const vs = await Speech.getAvailableVoicesAsync();
    const gb = (vs || []).filter((v) => /en[-_](gb|ie|us)/i.test(v.language || ''));
    const f = gb.find((v) => /gba|gbc|tpf|female/i.test((v.identifier || '') + ' ' + (v.name || '')));
    enVoiceF = (f || {}).identifier || null;
  } catch (e) { /* keep default */ }
  return enVoiceF;
};
const pickVoice = async () => {
  if (enVoice !== undefined) return enVoice;
  enVoice = null;
  try {
    const vs = await Speech.getAvailableVoicesAsync();
    const gb = (vs || []).filter((v) => /en[-_]gb/i.test(v.language || ''));
    const male = gb.find((v) => /gbd|gbb|rjs|male/i.test((v.identifier || '') + ' ' + (v.name || '')));
    enVoice = (male || gb[0] || {}).identifier || null;
  } catch (e) { /* keep default */ }
  return enVoice;
};
// Jarvis taking the initiative: ring + notification + spoken alert
const alertUser = (title, text) => {
  try { Native && Native.alertMe(title, text); } catch (e) { /* ignore */ }
  say(text);
};
const needsYou = (t) => /\?\s*$/.test(t) || /\b(i have a (doubt|question)|need your (input|approval|decision|confirmation)|please confirm|shall i|should i)\b/i.test(t);
const projectDone = (t) => /\b(project|website|app|build|task|report)\b.*\b(complete|completed|finished|done|ready)\b/i.test(t) || /\b(finished|completed)\b.*\b(project|website|app|build|task|report)\b/i.test(t);

// ---- reminders, briefing, messages ----
const msgBuf = [];
const parseWhen = (str) => {
  let m = /\bin\s+(\d+|an?|one|two|three|five|ten|fifteen|twenty|thirty)\s*(second|minute|min|hour|hr)s?\b/.exec(str);
  const W = { a: 1, an: 1, one: 1, two: 2, three: 3, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30 };
  if (m) { const n = W[m[1]] || parseInt(m[1], 10); const u = m[2][0]; return Date.now() + n * (u === 's' ? 1000 : u === 'm' ? 60000 : 3600000); }
  m = /\bat\s+(\d{1,2})(?::|\s)?(\d{2})?\s*(a\.?m\.?|p\.?m\.?)?\b/.exec(str);
  if (m) {
    let h = parseInt(m[1], 10); const mi = m[2] ? parseInt(m[2], 10) : 0; const ap = (m[3] || '').replace(/\./g, '');
    if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0;
    if (h > 23 || mi > 59) return null;
    const d = new Date(); d.setHours(h, mi, 0, 0);
    if (!ap && d.getTime() < Date.now() - 1000) { d.setHours(h + 12 > 23 ? h : h + 12, mi, 0, 0); }
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  return null;
};
let alarmId = 100;
const fmtTime = (ms) => new Date(ms).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
async function briefing() {
  const parts = [];
  const h = new Date().getHours();
  parts.push((h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening') + ', sir.');
  try {
    const pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 8000, maximumAge: 600000 }));
    const { latitude: la, longitude: lo } = pos.coords;
    const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + la + '&longitude=' + lo + '&current=temperature_2m,weather_code&daily=temperature_2m_max,precipitation_probability_max&timezone=auto&forecast_days=1');
    const j = await r.json();
    const code = j.current.weather_code;
    const sky = code === 0 ? 'clear' : code < 4 ? 'partly cloudy' : code < 50 ? 'foggy' : code < 70 ? 'rainy' : code < 80 ? 'snowy' : code < 90 ? 'showery' : 'stormy';
    parts.push('It is ' + Math.round(j.current.temperature_2m) + ' degrees and ' + sky + ', with a high of ' + Math.round(j.daily.temperature_2m_max[0]) + ' and a ' + j.daily.precipitation_probability_max[0] + ' percent chance of rain.');
  } catch (e) { parts.push('I could not reach the weather today.'); }
  try {
    const p = await Calendar.getCalendarPermissionsAsync();
    if (p.granted) {
      const cals = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
      const a = new Date(); const b = new Date(); b.setHours(23, 59, 59, 999);
      const ev = (await Calendar.getEventsAsync(cals.map((c) => c.id), a, b)).sort((x, y) => new Date(x.startDate) - new Date(y.startDate));
      parts.push(ev.length ? 'You have ' + ev.length + ' event' + (ev.length > 1 ? 's' : '') + ' today: ' + ev.slice(0, 4).map((e) => e.title + ' at ' + fmtTime(new Date(e.startDate).getTime())).join(', ') + '.' : 'Your calendar is clear for the rest of today.');
    }
  } catch (e) { /* ignore */ }
  try { const lv = Math.round((await Battery.getBatteryLevelAsync()) * 100); if (lv >= 0) parts.push('Battery is at ' + lv + ' percent.'); } catch (e) { /* ignore */ }
  if (voicemail.length) parts.push('You have ' + voicemail.length + ' voicemail message' + (voicemail.length > 1 ? 's' : '') + '.');
  if (msgBuf.length) parts.push('You have ' + msgBuf.length + ' unread message' + (msgBuf.length > 1 ? 's' : '') + '. Say read my messages.');
  return parts.join(' ');
}
const NUMWORDS = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', oh: '0' };
const digits = (str) => str.toLowerCase().split(/\s+/).map((w) => (NUMWORDS[w] !== undefined ? NUMWORDS[w] : w)).join('');
let readNotifs = false;
let voicemail = []; // messages left by callers who replied to the busy text
const texted = {};
const textedNames = {};
let ringed = null, wasOffhook = false;
let lastCaller = null; // { number, name } while a call is ringing
let contactCache = null;
const tail10 = (n) => String(n || '').replace(/\D/g, '').slice(-10);
// Loads every contact once as { name, phoneNumbers:[{number}] } using the new class-based expo-contacts API.
async function loadContacts() {
  if (contactCache) return contactCache;
  let rows;
  try {
    rows = await Contacts.Contact.getAllDetails([Contacts.ContactField.FULL_NAME, Contacts.ContactField.GIVEN_NAME, Contacts.ContactField.FAMILY_NAME, Contacts.ContactField.PHONES]);
  } catch (e1) {
    const r = await Contacts.getContactsAsync({ fields: [Contacts.Fields.PhoneNumbers], pageSize: 2000 });
    rows = (r.data || []).map((c) => ({ fullName: c.name, phones: c.phoneNumbers || [] }));
  }
  contactCache = (rows || []).map((c) => ({
    name: c.fullName || [c.givenName, c.familyName].filter(Boolean).join(' '),
    phoneNumbers: (c.phones || []).filter((p) => p && p.number),
  })).filter((c) => c.name);
  return contactCache;
}
async function nameForNumber(num) {
  try {
    let p = { granted: true };
    try { p = await Contacts.getPermissionsAsync(); } catch (e) {}
    if (!p.granted) return null;
    const list = await loadContacts();
    const t = tail10(num);
    const hit = list.find((c) => c.phoneNumbers.some((p2) => tail10(p2.number) === t));
    return hit ? hit.name : null;
  } catch (e) { return null; }
}
async function findContact(name) {
  try {
    try {
      const p = await Contacts.requestPermissionsAsync();
      if (!p.granted) return { err: 'I need the contacts permission, sir.' };
    } catch (e) {}
    const list = await loadContacts();
    const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    const q = norm(name);
    const withNum = list.filter((c) => c.phoneNumbers.length);
    let hits = withNum.filter((c) => norm(c.name) === q);
    let exact = hits.length > 0;
    if (!hits.length) hits = withNum.filter((c) => norm(c.name).startsWith(q));
    if (!hits.length) hits = withNum.filter((c) => q.split(' ').every((w) => norm(c.name).split(' ').indexOf(w) >= 0));
    if (!hits.length) return { err: 'I could not find ' + name + ' in your contacts, sir.' };
    const names = hits.map((c) => c.name).filter((v, i, a2) => a2.indexOf(v) === i);
    if (names.length > 1) return { err: 'I found several: ' + names.slice(0, 4).join(', ') + '. Which one, sir? Say the full name.' };
    const nums = hits.reduce((acc, c) => acc.concat(c.phoneNumbers.map((p3) => tail10(p3.number))), []).filter((v, i, a3) => a3.indexOf(v) === i);
    if (nums.length > 1) return { err: names[0] + ' has more than one number saved, sir. I will not guess. Please say the number, or fix the contact.' };
    const hit = hits[0];
    return { name: hit.name, number: hit.phoneNumbers[0].number.replace(/[^\d+]/g, ''), exact };
  } catch (e) { contactCache = null; return { err: 'I could not read your contacts, sir. (' + String(e && e.message ? e.message : e).slice(0, 120) + ')' }; }
}
let pendingReply = null; // { name, text, app } reply through a chat app's notification
let pendingSms = null; // { number, text } waiting for the spoken word "send"


// ---- trusted contacts: Jarvis may send WhatsApp / SMS to these people without a tap ----
let AS = null; try { AS = require('@react-native-async-storage/async-storage').default; } catch (e) { AS = null; }
const sleep2 = (ms) => new Promise((r) => setTimeout(r, ms));
let trusted = null;
async function loadTrusted() { if (trusted) return trusted; try { const v = AS && (await AS.getItem('jarvis.trusted')); trusted = v ? JSON.parse(v) : []; } catch (e) { trusted = []; } return trusted; }
async function saveTrusted() { try { if (AS) await AS.setItem('jarvis.trusted', JSON.stringify(trusted || [])); } catch (e) { /* ignore */ } }
async function isTrusted(name) { const t = await loadTrusted(); const q = String(name || '').toLowerCase().trim(); return !!q && t.indexOf(q) >= 0; }
function waNumber(n) { let d = String(n || '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '0') d = d.slice(1); if (d.length === 10) d = '91' + d; return d; }
async function whatsappTo(c, text, auto) {
  try { await Linking.openURL('https://wa.me/' + waNumber(c.number) + '?text=' + encodeURIComponent(text)); } catch (e) { return 'I could not open WhatsApp, sir. It may not be installed.'; }
  if (!auto) return 'The message to ' + c.name + ' is ready in WhatsApp, sir. Tap send. To let me send for you, say approve ' + c.name + ' for auto send.';
  if (!Native || !Native.accessibilityEnabled()) { return 'The message is ready in WhatsApp, sir. Please tap send yourself. For me to send next time, hold both volume keys to switch Jarvis on first, and I will switch it off again afterwards so your payment apps keep working.'; }
  await sleep2(3200);
  for (let i = 0; i < 8; i++) {
    const r = Native.phoneAction('tap_exact', 'Send');
    if (r === 'ok') { accOff(2500); return 'Sent to ' + c.name + ' on WhatsApp, sir: ' + text + '. I am switching my Accessibility off again.'; }
    await sleep2(900);
  }
  return 'I opened the chat with ' + c.name + ' but could not find the Send button, sir. Please tap it.';
}

// ---- Instagram by name: opens the exact chat from a saved username, types the message, then waits for "send" ----
let igMap = null;
let pendingIg = null; // { name, user, text }
async function loadIg() { if (igMap) return igMap; try { const v = AS && (await AS.getItem('jarvis.ig')); igMap = v ? JSON.parse(v) : {}; } catch (e) { igMap = {}; } return igMap; }
async function saveIg() { try { if (AS) await AS.setItem('jarvis.ig', JSON.stringify(igMap || {})); } catch (e) { /* ignore */ } }
const igKey = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const igUser = (u) => String(u || '').trim().replace(/^@/, '').replace(/\s+/g, '');
async function igTap(labels) { for (let i = 0; i < labels.length; i++) { if (Native.phoneAction('tap_exact', labels[i]) === 'ok') return true; } return false; }
async function instagramTo(name, user, text, auto) {
  try { await Linking.openURL('https://ig.me/m/' + encodeURIComponent(user)); } catch (e) { return 'I could not open Instagram, sir. It may not be installed.'; }
  if (!Native || !Native.accessibilityEnabled()) { return 'Instagram is open on the chat with ' + name + ', sir. Please type and send it yourself. For me to do it next time, hold both volume keys to switch Jarvis on first, and I will switch it off again afterwards.'; }
  await sleep2(4500);
  let typed = false;
  for (let i = 0; i < 4 && !typed; i++) {
    let r = Native.phoneAction('type', text);
    if (r !== 'ok') { await igTap(['Message...', 'Message…', 'Message']); await sleep2(700); r = Native.phoneAction('type', text); }
    typed = r === 'ok';
    if (!typed) await sleep2(1200);
  }
  if (!typed) return 'I opened the chat with ' + name + ' but could not type in it, sir. I have not sent anything. Please type it yourself.';
  if (!auto) { pendingIg = { name, user, text }; return 'I have typed your message to ' + name + ' on Instagram, sir: ' + text + '. Say send to confirm, or cancel.'; }
  return await instagramSend(name, text);
}
async function instagramSend(name, text) {
  for (let i = 0; i < 6; i++) {
    if (await igTap(['Send'])) { accOff(2500); return 'Sent to ' + name + ' on Instagram, sir: ' + text + '. I am switching my Accessibility off again.'; }
    await sleep2(800);
  }
  return 'I typed the message but could not find the Send button, sir. Please tap it.';
}

// Safety stop-list: Jarvis never taps these on its own, even if asked. The owner presses them.
const DANGER = /\b(pay|payment|pay now|transfer|send money|confirm payment|place order|buy|purchase|checkout|delete|remove account|erase|factory reset|uninstall|format|wipe|withdraw|donate|subscribe|authori[sz]e|approve payment)\b/i;
const NEED_A11Y = 'Jarvis is switched off in Accessibility, sir, so your payment apps keep working. Hold both volume keys to switch me on for this task. I will switch off again afterwards.';
// After a task that needed Accessibility, Jarvis switches itself off so Google Pay and banking apps are not blocked.
const accOff = (ms) => setTimeout(() => { try { Native && Native.accessibilityOff && Native.accessibilityOff(); } catch (e) { /* ignore */ } }, ms || 2500);
function phone(kind, arg) {
  if (!Native) return 'My native controls are not available in this build, sir.';
  if (!Native.accessibilityEnabled()) { return NEED_A11Y; }
  if ((kind === 'tap_text' || kind === 'tap_exact') && DANGER.test(String(arg || ''))) return 'I will not tap "' + arg + '" on my own, sir. That one is for you to press yourself.';
  const r = Native.phoneAction(kind, arg || '');
  if (r === 'ok') return 'Done, sir.';
  if (r === 'not-found') return 'I cannot see "' + arg + '" on the screen, sir.';
  if (r === 'nothing-to-scroll') return 'There is nothing to scroll here, sir.';
  if (r === 'no-field') return 'No text field is selected, sir.';
  return 'That did not work, sir.';
}


// ---- natural messaging: "open whatsapp and text Abbu Saudi hello" with no special words ----
let pendingWa = null; // { c, body } when the name was only a partial match, waiting for "yes"
const normN = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const stripQ = (x) => String(x || '').replace(/^[\s"'\u201c\u201d\u2018\u2019]+|[\s"'\u201c\u201d\u2018\u2019]+$/g, '').trim();
// Splits "<name words> <message words>" by checking the real contact list, longest name first.
async function splitContactMessage(rest) {
  const words = stripQ(rest).split(/\s+/).filter(Boolean);
  if (words.length < 2) return { err: 'Who should I message, and what should I say, sir?' };
  try { const p = await Contacts.requestPermissionsAsync(); if (!p.granted) return { err: 'I need the contacts permission, sir.' }; } catch (e) { /* ignore */ }
  let list;
  try { list = (await loadContacts()).filter((c) => c.phoneNumbers.length); } catch (e) { return { err: 'I could not read your contacts, sir.' }; }
  const maxK = Math.min(words.length - 1, 4);
  for (let k = maxK; k >= 1; k--) { // 1. exact full-name match, longest name first
    const q = normN(words.slice(0, k).join(' '));
    const hits = list.filter((c) => normN(c.name) === q);
    if (hits.length) {
      const nums = hits.reduce((a, c) => a.concat(c.phoneNumbers.map((p) => tail10(p.number))), []).filter((v, i, a) => a.indexOf(v) === i);
      if (nums.length > 1) return { err: hits[0].name + ' has more than one number saved, sir. I will not guess. Please fix the contact or say the number.' };
      return { c: { name: hits[0].name, number: hits[0].phoneNumbers[0].number.replace(/[^\d+]/g, ''), exact: true }, body: stripQ(words.slice(k).join(' ')) };
    }
  }
  for (let k = maxK; k >= 1; k--) { // 2. partial match: only if it points to exactly one person
    const q = normN(words.slice(0, k).join(' '));
    const hits = list.filter((c) => normN(c.name).startsWith(q) || q.split(' ').every((w) => normN(c.name).split(' ').indexOf(w) >= 0));
    const names = hits.map((c) => c.name).filter((v, i, a) => a.indexOf(v) === i);
    if (names.length === 1) {
      const nums = hits[0].phoneNumbers.map((p) => tail10(p.number)).filter((v, i, a) => a.indexOf(v) === i);
      if (nums.length > 1) return { err: names[0] + ' has more than one number saved, sir. I will not guess.' };
      return { c: { name: names[0], number: hits[0].phoneNumbers[0].number.replace(/[^\d+]/g, ''), exact: false }, body: stripQ(words.slice(k).join(' ')), partial: true };
    }
    if (names.length > 1 && k === 1) return { err: 'I found several: ' + names.slice(0, 4).join(', ') + '. Which one, sir? Say the full name.' };
  }
  return { err: 'I could not find ' + words[0] + ' in your contacts, sir.' };
}

// Handles commands that only the native app can do. Returns a spoken reply, or null to let the web Jarvis answer.
async function nativeCommand(raw) {
  const t = raw.toLowerCase().replace(/^(?:hey |ok |okay )?jarvis[,.:!?]?\s*/, '').replace(/[.!?]+$/, '').replace(/^(?:please |can you |could you |would you |give me |show me |tell me )+/, '').trim();
  const tO = raw.replace(/^(?:hey |ok |okay )?jarvis[,.:!?]?\s*/i, '').replace(/[.!?]+$/, '').replace(/^(?:please |can you |could you |would you |give me |show me |tell me )+/i, '').trim();
  const rc = (x) => { if (!x) return x; const q = String(x); const i = tO.toLowerCase().lastIndexOf(q.toLowerCase()); return (i >= 0 && tO.length === t.length) ? tO.substr(i, q.length) : q; }; // restores the capital letters you typed
  let m;
  if (pendingReply) {
    if (/^(send|yes|confirm|go ahead|send it)$/.test(t)) {
      const p = pendingReply; pendingReply = null;
      const r = Native ? Native.replyTo(p.name, p.text) : 'none';
      return r === 'ok' ? 'Replied on ' + p.app + ', sir.' : 'I could not send that reply, sir. The notification may have gone.';
    }
    if (/^(cancel|no|stop|don.?t send)/.test(t)) { pendingReply = null; return 'Cancelled, sir.'; }
  }
  m = /^reply(?: to)?\s+([a-z][a-z .'-]{1,40}?)\s+(?:saying|say|that says|with)\s+(.+)$/.exec(t);
  if (m && Native) {
    const app = Native.canReply(m[1].trim());
    if (app) { pendingReply = { name: m[1].trim(), text: m[2], app }; return 'I will reply to ' + m[1].trim() + ' on ' + app + ': ' + m[2] + '. Say send to confirm, or cancel.'; }
  }
  if (pendingWa) {
    if (/^(yes|yeah|yep|correct|confirm|go ahead|send|send it|that.?s right)$/.test(t)) { const p = pendingWa; pendingWa = null; return await whatsappTo(p.c, p.body, false); }
    if (/^(cancel|no|nope|stop|wrong|don.?t send)/.test(t)) { pendingWa = null; return 'Cancelled, sir. I sent nothing.'; }
  }
  if (pendingIg) {
    if (/^(send|yes|confirm|go ahead|send it)$/.test(t)) { const p = pendingIg; pendingIg = null; return await instagramSend(p.name, p.text); }
    if (/^(cancel|no|stop|don.?t send)/.test(t)) { pendingIg = null; return 'Cancelled, sir. The text is still typed in Instagram if you want it.'; }
  }
  if (pendingSms) {
    if (/^(send|yes|confirm|go ahead|send it)$/.test(t)) {
      const p = pendingSms; pendingSms = null;
      if (!Native) return 'My native controls are not available, sir.';
      const r = Native.sendSms(p.number, p.text);
      return r === 'ok' ? 'Sent, sir.' : r === 'permission' ? 'I need the SMS permission, sir. Please allow it and ask again.' : 'The message could not be sent, sir.';
    }
    if (/^(cancel|no|stop|don.?t send)/.test(t)) { pendingSms = null; return 'Cancelled, sir.'; }
  }

  // ---- Instagram by name ----
  m = /^(?:save |set |remember )?instagram (?:username |user name |id |handle )?(?:of|for)\s+([a-z][a-z .'-]{1,40}?)\s+(?:is|=|as)\s+@?([a-z0-9._]{2,30})$|^(?:save |set |remember )?([a-z][a-z .'-]{1,40}?)(?:'s| s)? instagram (?:username |user name |id |handle )?(?:is|=|as)\s+@?([a-z0-9._]{2,30})$/.exec(t.replace(/\s+underscore\s+/g, '_'));
  if (m) {
    const nm = (m[1] || m[3]).trim(); const u = igUser(m[2] || m[4]);
    const mp = await loadIg(); mp[igKey(nm)] = u; await saveIg();
    return 'Saved, sir. ' + nm + ' is @' + u + ' on Instagram.';
  }
  if (/^(?:instagram|insta) (?:contacts|usernames|list)$|^who (?:do i have|is saved) on instagram$/.test(t)) {
    const mp = await loadIg(); const ks = Object.keys(mp);
    return ks.length ? 'I have these on Instagram, sir: ' + ks.map((k) => k + ' is ' + mp[k]).join('. ') : 'No Instagram usernames saved yet, sir. Say Instagram username of, then the name, is, then the username.';
  }
  m = /^(?:approve|trust)\s+(?:instagram|insta)\s+(?:for\s+)?([a-z][a-z .'-]{1,40}?)$|^(?:approve|trust)\s+([a-z][a-z .'-]{1,40}?)\s+on\s+(?:instagram|insta)$/.exec(t);
  if (m) {
    const nm = (m[1] || m[2]).trim(); const mp = await loadIg();
    if (!mp[igKey(nm)]) return 'I do not have an Instagram username for ' + nm + ' yet, sir. Save it first.';
    const tl = await loadTrusted(); const k = 'ig:' + igKey(nm);
    if (tl.indexOf(k) < 0) { tl.push(k); await saveTrusted(); }
    return nm + ' is approved for Instagram auto send, sir.';
  }
  m = /^(?:instagram|insta)\s+@?([a-z0-9._ '-]{2,40}?)\s+(?:saying|say|that says|:)\s+(.+)$|^(?:text|message|dm|send (?:a )?(?:message|dm) to)\s+@?([a-z0-9._ '-]{2,40}?)\s+on\s+(?:instagram|insta)\s+(?:saying|say|that says|:)\s+(.+)$/.exec(t.replace(/\s+underscore\s+/g, '_'));
  if (m) {
    const nm = (m[1] || m[3]).trim(); const body = rc(m[2] || m[4]);
    const mp = await loadIg(); const u = mp[igKey(nm)];
    if (!u) return 'I do not have an Instagram username for ' + nm + ', sir. Say: Instagram username of ' + nm + ' is, then the username. I will not guess.';
    return await instagramTo(nm, u, body, (await loadTrusted()).indexOf('ig:' + igKey(nm)) >= 0);
  }
  // ---- trusted contacts and WhatsApp by name ----
  m = /^(?:approve|trust)\s+([a-z][a-z .'-]{1,40}?)(?:\s+(?:for|to|as)\s+(?:auto[- ]?send(?:ing)?|trusted(?: contacts?)?))?$/.exec(t);
  if (m && !/^(?:call|all)$/.test(m[1])) {
    const c = await findContact(m[1].trim());
    if (c.err) return c.err;
    const tl = await loadTrusted(); const k = c.name.toLowerCase().trim();
    if (tl.indexOf(k) < 0) { tl.push(k); await saveTrusted(); }
    return c.name + ' is now on your trusted list, sir. I will message them without asking for a tap.';
  }
  m = /^(?:untrust|unapprove|stop auto[- ]?sending to)\s+([a-z][a-z .'-]{1,40})$|^remove\s+([a-z][a-z .'-]{1,40}?)\s+from\s+(?:my\s+)?(?:trusted(?: contacts?)?|auto[- ]?send)$/.exec(t);
  if (m) {
    const nm = (m[1] || m[2]).trim(); const c = await findContact(nm); const key = (c.name || nm).toLowerCase().trim();
    const tl = await loadTrusted(); const i = tl.indexOf(key);
    if (i < 0) return nm + ' is not on your trusted list, sir.';
    tl.splice(i, 1); await saveTrusted(); return 'Removed ' + (c.name || nm) + ' from your trusted list, sir.';
  }
  if (/^(?:trusted|approved) contacts?$|^who (?:can|do) (?:you|i) (?:auto[- ]?send|trust)(?: to)?$|^list trusted contacts?$/.test(t)) {
    const tl = await loadTrusted();
    return tl.length ? 'I may message these people without asking, sir: ' + tl.join(', ') + '.' : 'Your trusted list is empty, sir. Say approve, then a name, for auto send.';
  }
  m = /^whatsapp\s+([a-z][a-z .'-]{1,40}?)\s+(?:saying|say|that says|:)\s+(.+)$|^(?:text|message|send (?:a )?message to|send whatsapp to)\s+([a-z][a-z .'-]{1,40}?)\s+on whatsapp\s+(?:saying|say|that says|:)\s+(.+)$/.exec(t);
  if (m) {
    const nm = (m[1] || m[3]).trim(); const body = rc(m[2] || m[4]);
    const c = await findContact(nm);
    if (c.err) return c.err;
    return await whatsappTo(c, body, c.exact && (await isTrusted(c.name)));
  }
  // natural WhatsApp: "open whatsapp and text X message", "text X message on whatsapp", "whatsapp X message"
  m = /^(?:(?:open|launch|start)\s+(?:the\s+)?)?whats ?app(?:\s+and)?\s+(?:(?:text|message|msg|send(?: a)?(?: message| text)?(?: to)?)\s+)?(.+)$|^(?:text|message|msg|send(?: a)?(?: message| text)?(?: to)?)\s+(.+?)\s+on\s+whats ?app$/.exec(t);
  if (m && !/^(?:call|all)\b/.test(m[1] || '')) {
    const r = await splitContactMessage(m[1] || m[2]);
    if (r.err) return r.err;
    r.body = rc(r.body);
    if (!r.body) return 'What should I say to ' + r.c.name + ', sir?';
    if (r.partial) { pendingWa = { c: r.c, body: r.body }; return 'I found ' + r.c.name + ' in your contacts, sir. Shall I send "' + r.body + '" to ' + r.c.name + ' on WhatsApp? Say yes or cancel.'; }
    return await whatsappTo(r.c, r.body, r.c.exact && (await isTrusted(r.c.name)));
  }
  // natural Instagram: "open instagram and text X message" using saved usernames, longest name first
  m = /^(?:(?:open|launch|start)\s+(?:the\s+)?)?(?:instagram|insta)(?:\s+and)?\s+(?:text|message|msg|dm|send(?: a)?(?: message| dm)?(?: to)?)\s+@?(.+)$|^(?:text|message|msg|dm)\s+(.+?)\s+on\s+(?:instagram|insta)$/.exec(t);
  if (m) {
    const words = stripQ(m[1] || m[2]).split(/\s+/).filter(Boolean);
    const mp = await loadIg();
    for (let k = Math.min(words.length - 1, 4); k >= 1; k--) {
      const nm = words.slice(0, k).join(' '); const u = mp[igKey(nm)];
      if (u) return await instagramTo(nm, u, rc(stripQ(words.slice(k).join(' '))), (await loadTrusted()).indexOf('ig:' + igKey(nm)) >= 0);
    }
    return 'I do not have an Instagram username saved for ' + (words[0] || 'that person') + ', sir. Say: Instagram username of, then the name, is, then the username. I will not guess.';
  }
  m = /^(?:open\s+)?(google|youtube)\s+(?:and\s+)?(?:search|look up|find)(?:\s+(?:for|about))?\s+(.+)$|^(?:search|look up)\s+(?:on\s+)?(google|youtube)\s+(?:for|about)\s+(.+)$|^(?:search|look up)\s+(.+?)\s+on\s+(google|youtube)$/.exec(t);
  if (m) {
    const site = m[1] || m[3] || m[6]; const q = stripQ(rc(m[2] || m[4] || m[5]));
    if (q) {
      const url = site === 'youtube' ? 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q) : 'https://www.google.com/search?q=' + encodeURIComponent(q);
      try { await Linking.openURL(url); } catch (e) { return 'I could not open the search, sir.'; }
      return 'Searching ' + (site === 'youtube' ? 'YouTube' : 'Google') + ' for ' + q + ', sir.';
    }
  }
  if (/^(answer|pick up|accept)( the)?( call| phone)?$/.test(t)) {
    if (!Native) return 'My native controls are not available, sir.';
    const r = Native.answerCall();
    return r === 'ok' ? 'Answered, sir.' : r === 'permission' ? 'I need the phone permission, sir.' : 'I could not answer that, sir.';
  }
  if (/^(reject|decline|hang up|end|cut)( the)?( call| phone)?$/.test(t)) {
    if (!Native) return 'My native controls are not available, sir.';
    const r = Native.endCall();
    return r === 'ok' ? 'Call ended, sir.' : r === 'permission' ? 'I need the phone permission, sir.' : 'I could not end that, sir.';
  }
  m = /^(?:text|sms|message|send (?:a )?(?:text|sms|message) to)\s+((?:\+?[\d]|zero|one|two|three|four|five|six|seven|eight|nine|oh)[\w\s+-]{4,30}?)\s+(?:saying|say|that says|message|:)\s+(.+)$/.exec(t);
  if (m) {
    const number = digits(m[1]).replace(/[^\d+]/g, '');
    if (number.length >= 8) { pendingSms = { number, text: m[2] }; return 'I will text ' + number.split('').join(' ') + ': ' + m[2] + '. Say send to confirm, or cancel.'; }
  }
  m = /^(?:read|announce)(?: my| all)? notifications?(?: aloud)?$|^notifications? on$/.exec(t);
  if (m) {
    if (Native && !Native.notificationAccessEnabled()) { try { Native.openNotificationSettings(); } catch (e) { /* ignore */ } return 'Please switch Jarvis on in Notification access, sir. I am opening it now. Then say it again.'; }
    readNotifs = true; return 'I will read your notifications aloud, sir.';
  }
  if (/^(?:stop reading|stop announcing|mute)(?: my)?(?: notifications?)?$|^notifications? off$/.test(t)) { readNotifs = false; return 'Notifications muted, sir.'; }
  m = /^(?:call|dial|phone|ring)\s+([a-z][a-z .'-]{1,40})$/.exec(t);
  if (m) {
    const c = await findContact(m[1].trim());
    if (c.err) return c.err;
    if (!Native) { Linking.openURL('tel:' + c.number); return 'Opening the dialler for ' + c.name + ', sir.'; }
    const r = Native.startCall(c.number);
    if (r === 'ok') return 'Calling ' + c.name + ', sir.';
    Linking.openURL('tel:' + c.number); return 'Opening the dialler for ' + c.name + ', sir.';
  }
  m = /^(?:text|sms|message|reply to)\s+([a-z][a-z .'-]{1,40}?)\s+(?:saying|say|that says)\s+(.+)$/.exec(t);
  if (m) {
    const c = await findContact(m[1].trim());
    if (c.err) return c.err;
    if (Native && c.exact && (await isTrusted(c.name))) { const r0 = Native.sendSms(c.number, m[2]); if (r0 === 'ok') return 'Texted ' + c.name + ', sir: ' + m[2]; }
    pendingSms = { number: c.number, text: m[2] };
    return 'I will text ' + c.name + ': ' + m[2] + '. Say send to confirm, or cancel.';
  }
  if (/^(i.?m busy|i am busy|busy|reject and text|decline and text|text busy)$/.test(t)) {
    if (!lastCaller || !lastCaller.number) return 'There is no call to answer for you, sir.';
    if (!Native) return 'My native controls are not available, sir.';
    const who = lastCaller; lastCaller = null;
    Native.endCall();
    const r = Native.sendSms(who.number, 'Kaleem is busy right now and will call you back as soon as he can. - Jarvis, his assistant');
    return r === 'ok' ? 'I declined the call and told ' + (who.name || 'the caller') + ' that you are busy, sir.' : 'I declined the call, sir, but could not send the text. Please allow the SMS permission.';
  }
  if (/^(play|read|check) (my )?(voicemail|voice mail|messages from callers)$/.test(t)) {
    if (!voicemail.length) return 'You have no voicemail, sir.';
    const v = voicemail.splice(0); return 'You have ' + v.length + ' message' + (v.length > 1 ? 's' : '') + '. ' + v.map((m) => m.from + ' says: ' + m.text).join('. ');
  }
  // ---- reminders / timers / alarms ----
  m = /^(?:remind me|set (?:a )?reminder)\s+(.+)$/.exec(t);
  if (m && Native) {
    const body = m[1]; const when = parseWhen(body);
    if (!when) return 'When shall I remind you, sir? Say, for example, remind me at six pm to call Rahul.';
    const what = body.replace(/\b(in\s+\S+\s+\S+|at\s+\d{1,2}(?::|\s)?(?:\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)\b/, '').replace(/^\s*(to|about)\s+/, '').replace(/\s+/g, ' ').replace(/^to\s+/, '').trim() || 'your reminder';
    Native.scheduleAlert(++alarmId, when, 'Jarvis reminder', 'Sir, a reminder: ' + what);
    return 'Reminder set for ' + fmtTime(when) + ': ' + what + '.';
  }
  m = /^(?:set (?:a )?(?:timer|alarm)(?: for)?|wake me)\s*(.*)$/.exec(t);
  if (m && Native) {
    const when = parseWhen(/^(in|at)\b/.test(m[1]) ? m[1] : (/\d+\s*(second|minute|min|hour|hr)/.test(m[1]) ? 'in ' + m[1] : 'at ' + m[1]));
    if (!when) return 'For how long, or at what time, sir?';
    Native.scheduleAlert(++alarmId, when, 'Jarvis alarm', 'Sir, your timer or alarm has gone off.');
    return 'Done. I will ring you at ' + fmtTime(when) + '.';
  }
  // ---- phone controls ----
  if (/^(?:turn on|switch on|enable)(?: the)? (?:flash ?light|torch|flash)$|^(?:flash ?light|torch) on$/.test(t)) return Native && Native.torch(true) ? 'Flashlight on, sir.' : 'I could not switch the flashlight on, sir.';
  if (/^(?:turn off|switch off|disable)(?: the)? (?:flash ?light|torch|flash)$|^(?:flash ?light|torch) off$/.test(t)) return Native && Native.torch(false) ? 'Flashlight off, sir.' : 'I could not switch it off, sir.';
  m = /^(?:set )?volume (?:to )?(\d{1,3})(?: percent)?$/.exec(t);
  if (m && Native) { Native.volume('set', Math.min(100, parseInt(m[1], 10))); return 'Volume set to ' + Math.min(100, parseInt(m[1], 10)) + ' percent, sir.'; }
  if (Native && /^(?:volume up|turn (?:it |the volume )?up|louder|increase (?:the )?volume)$/.test(t)) { Native.volume('up', 0); return 'Louder, sir.'; }
  if (Native && /^(?:volume down|turn (?:it |the volume )?down|quieter|decrease (?:the )?volume)$/.test(t)) { Native.volume('down', 0); return 'Quieter, sir.'; }
  if (Native && /^(?:max(?:imum)? volume|full volume)$/.test(t)) { Native.volume('max', 0); return 'Maximum volume, sir.'; }
  if (Native && /^(?:mute (?:the )?(?:volume|phone|sound))$/.test(t)) { Native.volume('mute', 0); return 'Muted, sir.'; }
  if (Native && /^(?:find my phone|where is my phone|ring my phone)$/.test(t)) { Native.findPhone(true); return 'Ringing at full volume, sir. Say stop ringing to silence it.'; }
  if (Native && /^(?:stop ringing|stop the alarm|i found it|found it)$/.test(t)) { Native.findPhone(false); return 'Silenced, sir.'; }
  m = /^(?:turn |switch )?(?:on |off )?(wi-?fi|bluetooth|brightness|airplane mode|flight mode|mobile data|data)(?: settings| on| off)?$|^(?:open )?(wi-?fi|bluetooth|brightness|airplane mode) settings$/.exec(t);
  if (m && Native) {
    const w = (m[1] || m[2]).replace('-', '');
    Native.openPanel(w === 'wifi' ? 'wifi' : w === 'bluetooth' ? 'bluetooth' : w === 'brightness' ? 'brightness' : /airplane|flight/.test(w) ? 'airplane' : 'data');
    return 'Opening the ' + w + ' controls, sir. Android does not let me flip that switch myself, so you only need one tap.';
  }
  // ---- briefing & messages ----
  if (/^(?:good (?:morning|afternoon|evening)(?: jarvis)?|(?:brief me|briefing|daily briefing|morning briefing|what.?s my day|my day))$|\bbriefing\b|\bbrief me\b/.test(t)) return await briefing();
  if (/\b(messages?|texts?|whatsapp|telegram)\b/.test(t) && /\b(read|check|any|old|older|previous|recent|new|unread|what about|do i have)\b/.test(t) && !/\b(saying|say|send)\b/.test(t)) {
    if (Native && !Native.notificationAccessEnabled()) { try { Native.openNotificationSettings(); } catch (e) { /* ignore */ } return 'Please switch Jarvis on in Notification access, sir, so I can see your messages. Then ask again.'; }
    if (!msgBuf.length) return 'No new messages since I started watching, sir. I can only read messages that arrive while Jarvis is running. Older ones are in your message apps.';
    const list = msgBuf.splice(0).slice(-6);
    return 'You have ' + list.length + ' message' + (list.length > 1 ? 's' : '') + '. ' + list.map((x) => x.from + (x.app ? ' on ' + x.app : '') + ' says: ' + x.text).join('. ') + '. Say reply to, then a name, then saying, and your message, if you wish to answer by text.';
  }
  if (/^(test alert|alert me|ring me)$/.test(t)) { alertUser('Jarvis', 'Sir, this is a test alert. I will ring you like this when I need you.'); return 'Test alert sent, sir.'; }
  if (/^(payment mode|pay mode|accessibility off|turn off accessibility|switch off accessibility|stop controlling)$/.test(t)) {
    if (!Native || !Native.accessibilityOff) return 'My native controls are not available in this build, sir.';
    const was = Native.accessibilityEnabled(); accOff(1500);
    return was ? 'Switching my Accessibility off, sir. Your payment apps are safe to use.' : 'I am already off, sir. Your payment apps are safe to use.';
  }
  if (/^(open|show) accessibility( settings)?$/.test(t)) { try { Native && Native.openAccessibilitySettings(); } catch (e) { /* ignore */ } return 'Opening Accessibility settings, sir.'; }
  if (/^(go )?back$/.test(t)) return phone('back');
  if (/^(go )?home$|^home screen$/.test(t)) return phone('home');
  if (/^(recent apps|recents|app switcher)$/.test(t)) return phone('recents');
  if (/^(show |open |pull down )?(notifications|notification shade)$/.test(t)) return phone('notifications');
  if (/^scroll down$|^swipe up$/.test(t)) return phone('scroll_down');
  if (/^scroll up$|^swipe down$/.test(t)) return phone('scroll_up');
  if (/^(?:read|tell me|what.?s on|what is on|what does)\s*(?:me\s+)?(?:my |the |this )?(?:screen|page)(?: say)?$|^what does this (?:say|show)$|^read this(?: out)?$/.test(t)) {
    if (!Native) return 'My native controls are not available in this build, sir.';
    if (!Native.accessibilityEnabled()) { return NEED_A11Y; }
    const r = String(Native.phoneAction('read_screen', '') || '');
    if (r === 'empty' || r === 'no-window') return 'I cannot see any text on this screen, sir.';
    if (r === 'not-enabled' || r === 'unknown') return 'Please update Jarvis and switch it on in Accessibility, sir.';
    return 'On your screen, sir: ' + r.slice(0, 900);
  }
  m = /^(?:open\s+)?(?:instagram|insta)\s+(?:and\s+)?(?:search|look up|find)(?:\s+(?:for|about))?\s+(.+)$|^(?:search|look up|find)\s+(.+?)\s+(?:on|in)\s+(?:instagram|insta)$/.exec(t);
  if (m) {
    let q = String(m[1] || m[2] || '').replace(/\b(reels?|videos?|posts?|pages?)\b/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!q) return 'What should I search for on Instagram, sir?';
    const tag = q.replace(/ /g, '');
    try { await Linking.openURL('https://www.instagram.com/explore/tags/' + encodeURIComponent(tag) + '/'); } catch (e) { return 'I could not open Instagram, sir.'; }
    return 'Opening Instagram posts for ' + q + ', sir.';
  }
  m = /^(?:tap|click|press|select)(?: on)?\s+(.+)$/.exec(t);
  if (m) return phone('tap_text', m[1]);
  m = /^type\s+(.+)$/.exec(t);
  if (m) return phone('type', m[1]);
  m = /^(?:please )?(?:open|launch|start)\s+(.+)$/.exec(t);
  if (m) {
    const name = m[1].replace(/^the\s+/, '').replace(/\s+app$/, '').trim();
    const pkg = APPS[name];
    if (pkg) { try { await launch(pkg); return 'Opening ' + name + ', sir.'; } catch (e) { return 'I could not open ' + name + ', sir. It may not be installed.'; } }
    return null;
  }
  m = /^(?:call|dial|phone)\s+(\+?[\d\s-]{6,16})$/.exec(t);
  if (m) { Linking.openURL('tel:' + m[1].replace(/[\s-]/g, '')); return 'Dialling, sir.'; }
  m = /^(?:navigate|directions|take me) to\s+(.+)$/.exec(t);
  if (m) { Linking.openURL('geo:0,0?q=' + encodeURIComponent(m[1])); return 'Navigating to ' + m[1] + ', sir.'; }
  m = /^whatsapp\s+(\+?\d{8,15})\s+(.+)$/.exec(t);
  if (m) { Linking.openURL('https://wa.me/' + m[1].replace('+', '') + '?text=' + encodeURIComponent(m[2])); return 'Message prepared in WhatsApp, sir. Tap send.'; }
  return null;
}

// Android WebView has no SpeechRecognition, so the Jarvis website's microphone never worked in the app.
// This shim, injected before the page loads, provides it and forwards to the phone's native recogniser.
const SHIM = `(function(){
  if (window.__nativeSR) return; window.__nativeSR = true; window.__nativeSay = true; window.__nativeAudio = true;
  var live = {}, cnt = 0, cur = null;
  try{ var ss0=window.speechSynthesis, os0=ss0&&ss0.speak, sq=0; if(os0){ ss0.speak=function(u){ try{ var p=u&&u.pitch; if(p===0.55||p===1.12||p===1.3){ var id='ag'+(++sq); window.ReactNativeWebView.postMessage(JSON.stringify({t:'say',id:id,text:String(u.text||''),pitch:p,rate:u.rate,agent:1})); return; } }catch(e){} return os0.apply(this,arguments); }; } }catch(e){}
  try{ var ss=window.speechSynthesis, os=ss&&ss.speak; if(os){ ss.speak=function(u){ try{ window.ReactNativeWebView.postMessage(JSON.stringify({t:'spoke',text:String(u&&u.text||'')})); }catch(e){} return os.apply(this,arguments); }; } }catch(e){}

  var NAT=/\\b(flash ?light|torch|volume|louder|quieter|mute (the )?(phone|sound|volume)|find my phone|ring my phone|stop ringing|remind me|set (a )?(timer|alarm)|briefing|brief me|good (morning|afternoon|evening)|(read|check|any|old|older|previous|recent|new|unread|what about)[a-z ]{0,20}(messages|messgaes|texts|whatsapp)|wi-?fi|bluetooth|brightness|airplane mode|voicemail|test alert|reply to|payment mode|pay mode|accessibility off|turn off accessibility|switch off accessibility|decline (the )?call|reject (the )?call|answer (the )?call|go home|go back|recent apps)\\b|^(call|text|whatsapp|instagram|insta|approve|trust|untrust) [a-z]|^(send|cancel|confirm)( it)?$/i;

  var MSG=/^(?:(?:hey |ok |okay )?jarvis[,.:!?]?\\s*)?(?:(?:(?:open|launch|start)\\s+(?:the\\s+)?)?(?:whats ?app|instagram|insta)\\s+(?:and\\s+)?(?:text|message|msg|dm|send)\\b.+|(?:text|message|msg|dm|send(?: a)?(?: message| text)?(?: to)?)\\s+.+\\s+on\\s+(?:whats ?app|instagram|insta)|(?:open\\s+)?(?:google|youtube)\\s+(?:and\\s+)?(?:search|look up|find)\\b.+|(?:open\\s+)?(?:instagram|insta)\\s+(?:and\\s+)?(?:search|look up|find)\\b.+|(?:search|look up|find)\\s+.+\\s+(?:on|in)\\s+(?:instagram|insta)|(?:read|tell me|what.?s on|what is on|what does)\\s*(?:me\\s+)?(?:my |the |this )?(?:screen|page)(?: say)?|what does this (?:say|show)|read this(?: out)?|(?:search|look up)\\s+.+\\s+on\\s+(?:google|youtube))$/i;
  var sentM={}, _jl;
  try{ Object.defineProperty(window,'__jLocal',{configurable:true,get:function(){return _jl;},set:function(f){ _jl=function(e,i){ try{ var t=String(e==null?'':e).trim().replace(/^(?:hey |ok |okay )?jarvis[,.:!?]?\\s*/i,'').replace(/[.!]+$/,''); if(MSG.test(t)){ var nw=Date.now(); if(!(sentM[t]&&nw-sentM[t]<20000)){ sentM[t]=nw; window.ReactNativeWebView.postMessage(JSON.stringify({t:'cmd',text:t})); return {reply:'On it, sir.',speech:'On it, sir.',actions:[],source:'local'}; } } }catch(x){} return typeof f==='function'?f.apply(this,arguments):null; }; }}); }catch(e){}
  window.__lt=[]; try{ new PerformanceObserver(function(l){ l.getEntries().forEach(function(e){ window.__lt.push(Math.round(e.duration)); if(window.__lt.length>200) window.__lt.shift(); }); }).observe({entryTypes:['longtask']}); }catch(e){}
  window.__diag=function(){
    var raw=window.__rawRaf||window.requestAnimationFrame, n=0, t0=performance.now();
    window.__toast('Measuring for 3 seconds... do not touch the screen');
    (function f(){ n++; if(performance.now()-t0<3000) raw(f); else {
      var fps=Math.round(n/3), ua=(navigator.userAgent.match(/Chrome[/]+[0-9.]+/)||['?'])[0], lt=window.__lt||[], mx=lt.length?Math.max.apply(null,lt):0;
      var anims=0; try{ anims=document.getAnimations().length; }catch(e){}
      window.__toast('DIAG | WebView '+ua+' | frames/sec '+fps+' | page elements '+document.getElementsByTagName('*').length+' | canvases '+document.getElementsByTagName('canvas').length+' | running animations '+anims+' | slow tasks '+lt.length+' (worst '+mx+' ms) | memory '+(performance.memory?Math.round(performance.memory.usedJSHeapSize/1048576)+' MB':'n/a'));
    } })();
  };
  window.__lite=true;
  try{ var _raf=window.requestAnimationFrame.bind(window), _gate=0; window.__rawRaf=_raf; window.requestAnimationFrame=function(cb){ return _raf(function w(ts){ var iv=window.__lite?50:0; if(ts===_gate||ts-_gate>=iv){ _gate=ts; cb(ts); } else { _raf(w); } }); }; }catch(e){}
  window.__setLite=function(on){ window.__lite=!!on; var o=document.getElementById('jlite'); if(o) o.remove(); if(on){ var st=document.createElement('style'); st.id='jlite'; st.textContent='*,*::before,*::after{animation:none!important;transition:none!important;box-shadow:none!important;filter:none!important;text-shadow:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;scroll-behavior:auto!important}'; (document.head||document.documentElement).appendChild(st); } };
  try{ document.addEventListener('DOMContentLoaded',function(){ window.__setLite(window.__lite); }); }catch(e){}
  try{ var _f=window.fetch.bind(window); window.fetch=function(u,o){ var us=String(u&&u.url||u||''); var ai=/generativelanguage\.googleapis\.com|openrouter\.ai/.test(us); var p=_f(u,o); if(!ai) return p; return p.then(function(r){ if(!r.ok){ try{ r.clone().text().then(function(t){ var h=/openrouter/.test(us)?'OpenRouter':'Gemini'; var m=t.replace(/key=[^&\s"']+/g,'key=***').replace(/sk-[A-Za-z0-9_-]+/g,'***').replace(/\s+/g,' ').slice(0,220); window.__toast&&window.__toast('AI error from '+h+' (HTTP '+r.status+'): '+m); }); }catch(e){} } return r; },function(err){ try{ window.__toast&&window.__toast('AI request failed: '+String(err&&err.message||err).slice(0,120)); }catch(e){} throw err; }); }; }catch(e){}
  window.__jb=0;
  window.addEventListener('load',function(){ setTimeout(function(){ try{ window.__toast('Jarvis app 1.7.3 - phone controls active'); }catch(e){} },2000); });
  function chatEl(){
    var q=document.querySelectorAll('textarea,input'), best=null;
    for(var i=0;i<q.length;i++){ var e=q[i], ph=(e.placeholder||'').toLowerCase(); if(e.type==='hidden'||e.type==='checkbox'||e.type==='radio'||e.offsetParent===null) continue; if(/type|mic|message|ask/.test(ph)) return e; if(!best&&(e.tagName==='TEXTAREA'||e.type==='text'||!e.type)) best=e; }
    return best;
  }
  function clearEl(el){ try{ var p=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(p,'value').set.call(el,''); el.dispatchEvent(new Event('input',{bubbles:true})); }catch(e){} }
  function trap(e){
    if(window.__jb) return;
    var el=chatEl(); if(!el) return;
    if(e.type==='keydown'){ if(e.key!=='Enter'||e.shiftKey||e.target!==el) return; }
    else {
      var tg=e.target; if(!tg||!tg.closest) return; var btn=tg.closest('button,[role=button],[data-act]'); if(!btn) return;
      var box=el.parentElement&&el.parentElement.parentElement; if(!box||!box.contains(btn)||btn.contains(el)) return;
      if(/mic|voice|speak/i.test((btn.getAttribute('aria-label')||'')+(btn.id||'')+(btn.className||'')+(btn.getAttribute('data-act')||''))) return;
    }
    var v=(el.value||'').trim(); if(/^diagnose( lag| speed)?$/i.test(v)){ e.preventDefault(); e.stopImmediatePropagation(); clearEl(el); window.__diag(); return; }
    if(!v||!(NAT.test(v)||MSG.test(v))) return;
    e.preventDefault(); e.stopImmediatePropagation(); clearEl(el);
    window.ReactNativeWebView.postMessage(JSON.stringify({t:'cmd',text:v}));
  }
  document.addEventListener('keydown',trap,true); document.addEventListener('click',trap,true);
  window.__toast=function(t){ try{ var d=document.createElement('div'); d.textContent=t; d.style.cssText='position:fixed;left:12px;right:12px;bottom:90px;z-index:99999;background:#06222f;color:#7fe8ff;border:1px solid #1fb6d9;border-radius:14px;padding:12px 14px;font:15px sans-serif'; document.body.appendChild(d); setTimeout(function(){d.remove();},t.indexOf('DIAG')===0?60000:14000); }catch(e){} };
  document.addEventListener('DOMContentLoaded',function(){ var st=document.createElement('style'); st.textContent='*{-webkit-backdrop-filter:none!important;backdrop-filter:none!important;text-shadow:none!important}'; document.head.appendChild(st); });
  function post(o){ try{ window.ReactNativeWebView.postMessage(JSON.stringify(o)); }catch(e){} }
  function SR(){ this.lang='en-IN'; this.continuous=false; this.interimResults=false; this.maxAlternatives=1; this._id=++cnt; live[this._id]=this; }
  SR.prototype.start=function(){ post({t:'start',id:this._id,lang:this.lang,continuous:!!this.continuous}); };
  SR.prototype.stop=function(){ post({t:'stop',id:this._id}); };
  SR.prototype.abort=function(){ post({t:'abort',id:this._id}); };
  SR.prototype.addEventListener=function(n,f){ this['on'+n]=f; };
  SR.prototype.removeEventListener=function(){};
  window.SpeechRecognition = window.webkitSpeechRecognition = SR;
  window.__sre = function(id, type, d){
    var r = live[id]; if(!r) return;
    var h = r['on'+type]; if(typeof h!=='function') return;
    if (type==='result'){
      if (d.final && (NAT.test(d.text||'')||MSG.test(d.text||''))) { post({t:'cmd',text:d.text}); var he=r['onend']; if(typeof he==='function') he.call(r,{}); return; }
      var alt = [{transcript:d.text, confidence:1}]; alt.isFinal = !!d.final;
      h.call(r, {resultIndex:0, results:[alt]});
    } else if (type==='error'){ h.call(r, {error:d.error}); }
    else { h.call(r, {}); }
  };
})();true;`;

// Types a command into the website chat and presses send (used when the wake word hears a non-native command).
const injectChat = (text) => `(function(){try{
  var t=${JSON.stringify(text)};
  var el=document.querySelector('input[placeholder*="Type"],textarea[placeholder*="Type"]')||document.querySelector('textarea')||document.querySelector('input[type=text]');
  if(!el){return;}
  var proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto,'value').set.call(el,t);
  el.dispatchEvent(new Event('input',{bubbles:true}));
  window.__jb=1;
  var b=document.querySelector('[data-act="send"]')||document.querySelector('button[type=submit]');
  if(b){b.click();}else{el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:13,bubbles:true}));}
  setTimeout(function(){window.__jb=0;},400);
}catch(e){}})();true;`;

export default function App() {
  useKeepAwake();
  const web = useRef(null);
  const curId = useRef(null);
  const mode = useRef('idle'); // 'idle' | 'web' | 'wake'
  const wakeOn = useRef(false);
  const lastFinal = useRef('');
  const awaiting = useRef(false);
  const [lite, setLite] = useState(true);
  const [wake, setWake] = useState(false);
  const [status, setStatus] = useState('');

  const send = (type, data) => {
    if (!web.current || curId.current == null) return;
    web.current.injectJavaScript('window.__sre&&window.__sre(' + curId.current + ',' + JSON.stringify(type) + ',' + JSON.stringify(data || {}) + ');true;');
  };

  const lastBegin = useRef(0);
  const gap = useRef(700);
  const beginWake = () => {
    if (!wakeOn.current) return;
    mode.current = 'wake';
    const now = Date.now();
    gap.current = now - lastBegin.current < 2500 ? Math.min(gap.current * 1.6, 5000) : 700;
    lastBegin.current = now;
    beep(true);
    try { ExpoSpeechRecognitionModule.start({ lang: 'en-IN', interimResults: true, continuous: true, maxAlternatives: 1, contextualStrings: ['Jarvis'] }); }
    catch (e) { setStatus('Speech error: ' + (e && e.message ? e.message : 'unknown')); }
  };

  useSpeechRecognitionEvent('start', () => { if (mode.current === 'web') send('start'); });
  useSpeechRecognitionEvent('result', async (e) => {
    const text = (e.results && e.results[0] && e.results[0].transcript) || '';
    if (!text) return;
    if (mode.current === 'web') {
      if (e.isFinal) {
        const reply = await nativeCommand(text);
        if (reply) { setStatus('Heard: ' + text); say(reply); send('end'); mode.current = 'idle'; try { ExpoSpeechRecognitionModule.abort(); } catch (x) { /* ignore */ } return; }
      }
      send('result', { text, final: !!e.isFinal });
      return;
    }
    if (mode.current !== 'wake' || !e.isFinal || text === lastFinal.current) return;
    lastFinal.current = text;
    const w = WAKE.exec(text);
    let cmd = '';
    if (w) cmd = text.slice(w.index + w[0].length).replace(/^[\s,.:!-]+/, '');
    else if (awaiting.current || pendingSms || pendingReply || pendingIg || (Date.now() < followUntil && text.trim().length > 2)) cmd = text;
    else return;
    if (!cmd) { awaiting.current = true; setStatus('Yes, sir?'); say(w && AGENT_WAKE.test(w[0].trim()) ? 'Yes, Boss?' : 'Yes, sir?'); return; }
    awaiting.current = false;
    setStatus('Heard: ' + cmd);
    const reply = await nativeCommand(cmd);
    if (reply) say(reply);
    else if (web.current) {
      // an agent name used as the wake word sends the task to that agent (ULTRON / EDITH / FRIDAY)
      const ag = w && AGENT_WAKE.exec(w[0].trim());
      const who = ag ? (/friday/i.test(ag[0]) ? 'FRIDAY' : ag[0].toUpperCase()) : '';
      web.current.injectJavaScript(injectChat(who ? who + ', ' + cmd : cmd));
    }
  });
  useSpeechRecognitionEvent('error', (e) => {
    if (mode.current === 'web') { send('error', { error: e.error || 'unknown' }); return; }
    if (e.error === 'not-allowed') { wakeOn.current = false; setWake(false); setStatus('Microphone permission denied'); }
  });
  useSpeechRecognitionEvent('end', () => {
    if (mode.current === 'web') { send('end'); mode.current = 'idle'; }
    if (wakeOn.current) setTimeout(beginWake, gap.current);
  });

  // Speaks text sent by the website through the phone's own voice. It unmutes the music stream first
  // (the wake-word listener mutes it), which is why the website's own audio was silent.
  const sayWeb = async (id, text, friday, opt) => {
    curSay = id;
    if (beepMuted) beep(false);
    const toWeb = (kind, info) => { try { web.current && web.current.injectJavaScript('window.__nsEv&&window.__nsEv(' + JSON.stringify(id) + ',' + JSON.stringify(kind) + ',' + JSON.stringify(info || '') + ');true;'); } catch (e) { /* ignore */ } };
    const finish = () => { if (curSay !== id) return; curSay = null; toWeb('end'); if (wakeActive) followUntil = Date.now() + 7000; if (wakeActive) setTimeout(() => { if (!curSay && !audioHold) beep(true); }, 400); };
    const body = String(text || '').slice(0, 3900);
    const ag = opt && opt.agent;
    const base = ag
      ? { language: 'en-GB', pitch: Math.min(2, Math.max(0.5, Number(opt.pitch) || 1)), rate: Math.min(1.4, Math.max(0.6, Number(opt.rate) || 1)) }
      : { language: 'en-GB', pitch: friday ? 1.05 : 0.8, rate: friday ? 1.0 : 0.95 };
    const v = ag && Number(opt.pitch) > 1.05 ? await pickFemaleVoice() : await pickVoice();
    let retried = false;
    const go = (withVoice) => {
      const opts = Object.assign({}, base, {
        onStart: () => toWeb('start'),
        onDone: finish,
        onStopped: finish,
        onError: (err) => {
          // the chosen voice may be missing: retry once with the phone's default voice, then give up and tell the page why
          if (!retried && curSay === id) { retried = true; toWeb('error', 'voice failed, retrying default: ' + String((err && err.message) || err || '')); go(false); return; }
          toWeb('error', String((err && err.message) || err || 'speech failed'));
          finish();
        },
      });
      if (withVoice && v) opts.voice = v;
      try { Speech.speak(body, opts); } catch (e) { toWeb('error', 'speak threw: ' + String(e && e.message)); finish(); }
    };
    if (curSay && curSay !== id) { try { Speech.stop(); } catch (e) { /* ignore */ } }
    curSay = id;
    go(true);
  };

  // Built-in voice test: speaks straight from the app, no website involved, and shows what happened.
  const testVoice = async () => {
    setStatus('Voice test: starting...');
    if (beepMuted) beep(false);
    let n = 0, names = '';
    try { const vs = await Speech.getAvailableVoicesAsync(); n = (vs || []).length; names = ((vs || []).filter((x) => /en[-_]gb/i.test(x.language || ''))[0] || {}).identifier || 'none'; } catch (e) { names = 'err'; }
    const picked = await pickVoice();
    setStatus('Voices: ' + n + ', British: ' + names + ', picked: ' + (picked || 'default') + '. Speaking...');
    const done = (m) => { setStatus(m); setTimeout(() => setStatus(''), 15000); if (wakeActive) setTimeout(() => { if (!curSay && !audioHold) beep(true); }, 400); };
    const attempt = (withVoice) => {
      const o = { language: 'en-GB', pitch: 0.8, rate: 0.95, onStart: () => setStatus('Voice test: SPEAKING' + (withVoice ? ' (British voice)' : ' (default voice)')), onDone: () => done('Voice test finished' + (withVoice ? ' (British voice)' : ' (default voice)') + '. Did you hear it, sir?'), onError: (e) => { if (withVoice) { setStatus('British voice failed (' + String((e && e.message) || e) + '), trying default...'); attempt(false); } else done('Voice test ERROR: ' + String((e && e.message) || e)); } };
      if (withVoice && picked) o.voice = picked;
      try { Speech.speak('Voice test, sir. If you can hear this, my voice works.', o); } catch (e) { done('Voice test threw: ' + String(e && e.message)); }
    };
    attempt(true);
  };

  // Old cached website files kept the phone running a stale Jarvis. Clear them once per launch, then reload fresh.
  const cleared = useRef(false);
  const CLEAR_JS = '(function(){var p=[];try{if(navigator.serviceWorker)p.push(navigator.serviceWorker.getRegistrations().then(function(r){return Promise.all(r.map(function(x){return x.unregister()}))}))}catch(e){}try{if(window.caches)p.push(caches.keys().then(function(k){return Promise.all(k.map(function(n){return caches.delete(n)}))}))}catch(e){}Promise.all(p).then(function(){window.ReactNativeWebView.postMessage(JSON.stringify({t:"swcleared"}))},function(){window.ReactNativeWebView.postMessage(JSON.stringify({t:"swcleared"}))})})();true;';

  const onMessage = async (ev) => {
    let m; try { m = JSON.parse(ev.nativeEvent.data); } catch (e) { return; }
    if (m.t === 'say') { sayWeb(m.id, m.text, !!m.friday, m.agent ? m : null); return; }
    if (m.t === 'swcleared') { if (web.current && !cleared.current) { cleared.current = true; try { web.current.clearCache && web.current.clearCache(true); } catch (e) { /* ignore */ } web.current.reload(); } return; }
    if (m.t === 'audio') {
      if (m.on) { audioHold = true; if (beepMuted) beep(false); }
      else { audioHold = false; if (wakeActive) setTimeout(() => { if (!curSay && !audioHold) beep(true); }, 600); }
      return;
    }
    if (m.t === 'saystop') { curSay = null; try { Speech.stop(); } catch (e) { /* ignore */ } return; }
    if (m.t === 'cmd') {
      let reply = null;
      try { reply = await nativeCommand(m.text || ''); } catch (e) { reply = 'Something went wrong with that command, sir.'; }
      if (reply) { say(reply); if (web.current) web.current.injectJavaScript('window.__toast&&window.__toast(' + JSON.stringify(reply.slice(0, 300)) + ');true;'); }
      else if (web.current) web.current.injectJavaScript(injectChat(m.text || ''));
      return;
    }
    if (m.t === 'spoke') {
      const tx = m.text || '';
      if (AppState.currentState !== 'active') {
        if (projectDone(tx)) alertUser('Jarvis: work complete', tx.slice(0, 200));
        else if (needsYou(tx)) alertUser('Jarvis needs you', tx.slice(0, 200));
      }
      return;
    }
    if (m.t === 'start') {
      curId.current = m.id;
      try {
        const p = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
        if (!p.granted) { send('error', { error: 'not-allowed' }); send('end'); setStatus('Microphone permission denied'); return; }
        try { ExpoSpeechRecognitionModule.abort(); } catch (e) { /* ignore */ }
        mode.current = 'web'; beep(false);
        setTimeout(() => {
          try { ExpoSpeechRecognitionModule.start({ lang: m.lang || 'en-IN', interimResults: true, continuous: !!m.continuous, maxAlternatives: 1, contextualStrings: ['Jarvis'] }); }
          catch (e) { mode.current = 'idle'; send('error', { error: 'audio-capture' }); send('end'); }
        }, 350);
      } catch (e) { send('error', { error: 'audio-capture' }); send('end'); setStatus('Speech error: ' + (e && e.message ? e.message : 'unknown')); }
    } else if (m.t === 'stop') { try { ExpoSpeechRecognitionModule.stop(); } catch (e) { /* ignore */ } }
    else if (m.t === 'abort') { try { ExpoSpeechRecognitionModule.abort(); } catch (e) { /* ignore */ } }
  };

  const toggleWake = async () => {
    if (wakeOn.current) {
      wakeOn.current = false; wakeActive = false; beep(false); setWake(false); setStatus('Wake word off'); mode.current = 'idle';
      try { ExpoSpeechRecognitionModule.abort(); } catch (e) { /* ignore */ }
      try { Native && Native.stopListenService(); } catch (e) { /* ignore */ }
      return;
    }
    const p = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!p.granted) { setStatus('Microphone permission needed'); return; }
    wakeOn.current = true; wakeActive = true; setWake(true); setStatus('Listening for "Jarvis"...');
    try { Native && Native.startListenService(); } catch (e) { /* ignore */ }
    beginWake();
  };

  useEffect(() => {
    let last = '';
    const go = async () => {
      const d = new Date(); const key = d.toDateString();
      if (d.getHours() >= 5 && d.getHours() < 11 && last !== key) { last = key; try { say(await briefing()); } catch (e) { /* ignore */ } }
    };
    const t0 = setTimeout(go, 6000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') go(); });
    return () => { clearTimeout(t0); try { sub.remove(); } catch (e) { /* ignore */ } };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'android') {
      const P = PermissionsAndroid.PERMISSIONS;
      PermissionsAndroid.requestMultiple([P.CAMERA, P.RECORD_AUDIO, P.ACCESS_FINE_LOCATION, P.ANSWER_PHONE_CALLS, P.READ_PHONE_STATE, P.SEND_SMS, P.POST_NOTIFICATIONS, P.CALL_PHONE, P.READ_CONTACTS, P.READ_CALENDAR, P.READ_CALL_LOG].filter(Boolean)).catch(() => {});
    }
  }, []);

  // Proactive Jarvis: speaks up on its own (low battery, upcoming calendar events) and reads notifications aloud.
  useEffect(() => {
    const said = new Set();
    let sub = null;
    try {
      if (Native && Native.addListener) {
        sub = Native.addListener('onNotification', (n) => {
          const ttl = String(n.title || '');
          if (/messag|sms/i.test(String(n.app || '') + String(n.pkg || '')) && Object.keys(textedNames).some((k) => ttl.includes(k))) {
            voicemail.push({ from: ttl, text: String(n.text || '').slice(0, 300) });
          }
          if (/whatsapp|telegram|messag|sms|mms|signal/i.test(String(n.pkg || '') + String(n.app || '')) && n.title && n.text) {
            msgBuf.push({ from: ttl, app: /whatsapp/i.test(String(n.pkg || '') + String(n.app || '')) ? 'WhatsApp' : /telegram/i.test(String(n.pkg || '') + String(n.app || '')) ? 'Telegram' : '', text: String(n.text).slice(0, 200) });
            if (msgBuf.length > 30) msgBuf.shift();
          }
          if (!readNotifs) return;
          const body = String(n.text || '').slice(0, 140);
          say('New ' + n.app + ' notification' + (n.title ? ' from ' + n.title : '') + (body ? '. ' + body : '') + '.');
        });
      }
    } catch (e) { /* ignore */ }
    let callSub = null, ringTimer = null;
    try {
      if (Native && Native.addListener) {
        callSub = Native.addListener('onCall', async (c) => {
          if (c.state === 'RINGING') {
            if (c.number) {
              if (lastCaller && lastCaller.number === c.number) return;
              const name = await nameForNumber(c.number);
              lastCaller = { number: c.number, name }; ringed = lastCaller; wasOffhook = false;
              say('Sir, you have a call from ' + (name || String(c.number).split('').join(' ')) + '. Say answer or reject.');
            } else if (!lastCaller) {
              ringTimer = setTimeout(() => { if (!lastCaller) say('Sir, you have an incoming call.'); }, 1200);
            }
          } else if (c.state === 'OFFHOOK') { wasOffhook = true; }
          else {
            const r = ringed; ringed = null; const answered = wasOffhook; wasOffhook = false;
            lastCaller = null; if (ringTimer) clearTimeout(ringTimer);
            if (r && r.number && !answered) {
              // IDLE after ringing without answering: text only if YOU declined (call-log type 5)
              setTimeout(() => {
                try {
                  const ty = Native.lastCallType(r.number);
                  const last = texted[tail10(r.number)] || 0;
                  if (ty === 5 && Date.now() - last > 600000) {
                    texted[tail10(r.number)] = Date.now(); textedNames[r.name || tail10(r.number)] = 1;
                    Native.sendSms(r.number, 'Kaleem is busy right now and will call you back as soon as he can. You may reply to this text with your message. - Jarvis, his assistant');
                    say('I told ' + (r.name || 'the caller') + ' that you are busy, sir.');
                  }
                } catch (e) { /* ignore */ }
              }, 1500);
            }
          }
        });
      }
    } catch (e) { /* ignore */ }
    const tick = async () => {
      try {
        const lvl = await Battery.getBatteryLevelAsync();
        const st = await Battery.getBatteryStateAsync();
        const pct = Math.round(lvl * 100);
        if (st !== Battery.BatteryState.CHARGING && st !== Battery.BatteryState.FULL && pct > 0) {
          const band = pct <= 5 ? 5 : pct <= 10 ? 10 : pct <= 15 ? 15 : pct <= 20 ? 20 : 0;
          if (band && !said.has('bat' + band)) { said.add('bat' + band); say('Sir, your battery is at ' + pct + ' percent. You may want to charge the phone.'); }
        } else { ['bat5', 'bat10', 'bat15', 'bat20'].forEach((k) => said.delete(k)); }
      } catch (e) { /* ignore */ }
      try {
        const perm = await Calendar.getCalendarPermissionsAsync();
        if (perm.granted) {
          const cals = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
          const now = new Date(), soon = new Date(now.getTime() + 15 * 60000);
          const evs = await Calendar.getEventsAsync(cals.map((c) => c.id), now, soon);
          evs.forEach((ev) => {
            const key = 'ev' + ev.id + ev.startDate;
            if (said.has(key)) return;
            said.add(key);
            const mins = Math.max(1, Math.round((new Date(ev.startDate).getTime() - now.getTime()) / 60000));
            say('Sir, ' + ev.title + ' starts in ' + mins + ' minute' + (mins > 1 ? 's' : '') + '.');
          });
        }
      } catch (e) { /* ignore */ }
    };
    const id = setInterval(tick, 60000);
    setTimeout(tick, 8000);
    return () => { clearInterval(id); try { sub && sub.remove(); callSub && callSub.remove(); } catch (e) { /* ignore */ } };
  }, []);

  return (
    <View style={s.root}>
      <StatusBar style="light" />
      <View style={s.bar}>
        <TouchableOpacity style={[s.btn, wake && s.on]} onPress={toggleWake}>
          <Text style={s.t}>{wake ? 'Wake word ON' : 'Wake word'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, lite && s.on]} onPress={() => { const n = !lite; setLite(n); if (web.current) web.current.injectJavaScript('window.__setLite&&window.__setLite(' + n + ');true;'); }}>
          <Text style={s.t}>{lite ? 'Smooth: ON' : 'Smooth: OFF'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.btn} onPress={testVoice}>
          <Text style={s.t}>Test voice</Text>
        </TouchableOpacity>
      </View>
      <WebView
        ref={web}
        source={{ uri: HOME }}
        style={s.web}
        injectedJavaScriptBeforeContentLoaded={SHIM}
        onMessage={onMessage}
        onLoadEnd={() => { if (!cleared.current && web.current) web.current.injectJavaScript(CLEAR_JS); }}
        javaScriptEnabled
        androidLayerType="none"
        nestedScrollEnabled
        cacheEnabled
        overScrollMode="never"
        domStorageEnabled
        geolocationEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        mediaCapturePermissionGrantType="grant"
        setSupportMultipleWindows={false}
        originWhitelist={['https://*', 'http://*', 'tel:*', 'mailto:*', 'intent:*', 'whatsapp:*', 'sms:*']}
        onShouldStartLoadWithRequest={(r) => {
          if (/^(tel:|sms:|mailto:|whatsapp:|intent:)/.test(r.url) || /^https:\/\/(wa\.me|api\.whatsapp\.com)/.test(r.url)) { Linking.openURL(r.url).catch(() => {}); return false; }
          return true;
        }}
      />
      {status ? <Text style={s.st}>{status}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#02121c', paddingTop: 28 },
  web: { flex: 1, backgroundColor: '#02121c' },
  bar: { flexDirection: 'row', gap: 8, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#02121c' },
  btn: { backgroundColor: 'rgba(6,20,29,.92)', borderColor: '#1fd6ff', borderWidth: 1, borderRadius: 999, paddingVertical: 5, paddingHorizontal: 11 },
  on: { backgroundColor: '#1fd6ff' },
  t: { color: '#dff8ff', fontWeight: '600', fontSize: 12 },
  st: { position: 'absolute', left: 12, bottom: 12, color: '#9fe9ff', fontSize: 12, backgroundColor: 'rgba(6,20,29,.9)', padding: 6, borderRadius: 8, maxWidth: 340 },
});
