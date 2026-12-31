const SUPABASE_URL = 'https://zjvqbfmxaibjcdpttgmj.supabase.co';
const SUPABASE_KEY = 'sb_publishable_oZIVgG4DUG8zo6C1hoPkJA_x4YbnKkA';
const VAPID_PUBLIC_KEY = 'BMPjOZf-fOI24uFcNXu_0JPIuoTG5tkbBWBStOV26a4tAgV6sm3ZNO_uD2Ur1Rg1UD5jEPHHV4oMFqSaZze8SHg';

// Herken een resetlink voordat Supabase de URL verwerkt.
let isPasswordRecovery =
  new URLSearchParams(window.location.hash.slice(1))
    .get('type') === 'recovery';

function showPasswordRecovery() {
  $('#loginView')?.classList.add('hidden');
  $('#appView')?.classList.add('hidden');
  $('#adminView')?.classList.add('hidden');
  $('#logoutBtn')?.classList.add('hidden');
  $('#resetPasswordView')?.classList.remove('hidden');
}

// Stabiliteitsupdate: begrens uitsluitend inlog- en leesverzoeken.
// Mutaties voor trainingen, tegoeden, klanten en inschrijvingen blijven ongewijzigd.
async function dscTimedFetch(input, init = {}) {
  const method = String(init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const url = new URL(input instanceof Request ? input.url : String(input), SUPABASE_URL);
  const timed = method === 'GET' || method === 'HEAD' ||
    (method === 'POST' && (
      url.pathname.endsWith('/auth/v1/token') ||
      /\/rest\/v1\/rpc\/(get_lessons_with_counts|dsc_ny27_state|dsc_my_training_totals)$/.test(url.pathname)
    ));
  if (!timed) return fetch(input, init);

  const controller = new AbortController();
  const upstream = init.signal || (input instanceof Request ? input.signal : null);
  const abort = () => controller.abort();
  if (upstream?.aborted) abort();
  else upstream?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 20000);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener('abort', abort);
  }
}

const supabaseClient = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_KEY,
  { global: { fetch: dscTimedFetch } }
);

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const fmtDate = d =>
  new Intl.DateTimeFormat('nl-NL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  }).format(new Date(d + 'T12:00:00'));

const esc = s =>
  String(s || '').replace(/[&<>"']/g, m => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  }[m]));

const toast = msg => {
  const t = $('#toast');

  if (!t) {
    console.log(msg);
    return;
  }

  t.textContent = msg;
  t.classList.remove('hidden');

  setTimeout(() => {
    t.classList.add('hidden');
  }, 2200);
};

let session = null;
let profile = null;
let lessons = [];
let trialLessons = [];
let myBookings = [];
let isAdmin = false;
let myWaitlist = [];

/* =========================
   NIEUWJAARSBOOTCAMP 2027 – gratis eenmalig evenement
========================= */
const dscNY27Date = '2027-01-04';
const dscNY27Time = '19:30';
const dscNY27StartsAt = new Date('2027-01-04T19:30:00+01:00');
let dscNY27State = null;
let dscNY27Owner = null;
let dscNY27Busy = false;
let dscNY27Request = 0;
function dscNY27IsSlot(date, time) {
  return String(date) === dscNY27Date && String(time || '').slice(0,5) === dscNY27Time;
}
function dscNY27IsLesson(lesson) { return dscNY27IsSlot(lesson?.lesson_date, lesson?.lesson_time); }
function dscNY27Upcoming() { return new Date() < dscNY27StartsAt; }
function dscNY27Markup() {
  return `<p class="ny27-kicker">🎉 DIEGOSPORTCOACH TRADITIE</p>
    <h2>Nieuwjaarsbootcamp &amp; borrel 🥂</h2>
    <span class="ny27-badge">GRATIS DEELNAME</span>
    <p class="ny27-info"><strong>Maandag 4 januari 2027</strong></p>
    <p class="ny27-info">📍 Station De Vink – parkeerplaats Voorschotenkant</p>
    <div class="ny27-schedule">
      <p class="ny27-info">💪 19:30–20:00 | Bootcamp</p>
      <p class="ny27-info">🍾 Vanaf 20:00 | Champagne</p>
    </div>
    <p class="ny27-welcome">Iedereen is welkom!</p>
    <p class="ny27-note">Onze jaarlijkse traditie. Geen trainingstegoed nodig.</p>`;
}
function dscNY27RenderMember() {
  const box = $('#dscNY27Lessons');
  if (!box) return;
  const mine = $('#mijn');
  mine?.querySelector('#dscNY27Mine')?.remove();
  if (!session?.user?.id || !dscNY27Upcoming()) { box.hidden = true; box.replaceChildren(); return; }
  const state = dscNY27Owner === session.user.id ? dscNY27State : null;
  const renderInto = (target, mineCard = false) => {
    target.hidden = false;
    target.innerHTML = dscNY27Markup();
    const info = document.createElement('p'); info.className='ny27-status';
    info.setAttribute('role','status');
    info.textContent = !state ? 'Inschrijven tijdelijk niet beschikbaar. Probeer het opnieuw.' : state.cancelled ? 'Deze bijeenkomst is geannuleerd.' : `${Number(state.count || 0)} aangemeld · Geen deelnemerslimiet${state.registered ? ' · Jij bent ingeschreven!' : ''}`;
    target.appendChild(info);
    const btn = document.createElement('button'); btn.type='button'; btn.className='ny27-action';
    btn.textContent = !state ? 'Opnieuw laden' : state.cancelled ? 'Geannuleerd' : !state.open ? 'Inschrijving gesloten' : state.registered ? 'Afmelden' : 'Gratis inschrijven';
    btn.disabled = dscNY27Busy || !!state && (!state.open || state.cancelled);
    btn.onclick = () => state ? dscNY27ChangeRegistration(!state.registered) : dscNY27LoadAndRender();
    target.appendChild(btn);
  };
  renderInto(box);
  if (state?.registered && !state.cancelled && mine) {
    const mineCard = document.createElement('div'); mineCard.id='dscNY27Mine'; mineCard.className='dsc-ny27';
    mine.prepend(mineCard); renderInto(mineCard,true);
  }
}
async function dscNY27Load() {
  const owner = session?.user?.id;
  const request = ++dscNY27Request;
  if (!owner || !dscNY27Upcoming()) { dscNY27State=null; dscNY27Owner=null; return; }
  if (owner !== dscNY27Owner) { dscNY27State=null; dscNY27Owner=owner; }
  try {
    const { data, error } = await supabaseClient.rpc('dsc_ny27_state');
    if (request !== dscNY27Request || session?.user?.id !== owner) return;
    if (error || !data || typeof data.registered !== 'boolean') { dscNY27State=null; return; }
    dscNY27State=data;
  } catch (error) { if (request === dscNY27Request && session?.user?.id === owner) dscNY27State=null; }
}
async function dscNY27LoadAndRender() { await dscNY27Load(); if(session?.user && profile) renderMine(); dscNY27RenderMember(); }
async function dscNY27ChangeRegistration(register) {
  if (dscNY27Busy || !session?.user || dscNY27Owner !== session.user.id || !dscNY27State?.open || !dscNY27Upcoming()) return;
  if (!register && !confirm('Wil je je afmelden voor de Nieuwjaarsbootcamp & borrel?')) return;
  const owner = session.user.id;
  dscNY27Busy=true; dscNY27Request++; dscNY27RenderMember();
  try {
    const {data,error} = await supabaseClient.rpc('dsc_ny27_set_registration',{p_registered:register});
    if (session?.user?.id !== owner) return;
    if (error) throw error;
    dscNY27Request++; dscNY27State=data;
    toast(register ? '🎉 Je bent gratis ingeschreven! Tot 4 januari!' : 'Je bent afgemeld. Je trainingstegoed blijft gelijk.');
  } catch(error) {
    if(session?.user?.id===owner){toast('Aanmelding aanpassen mislukt: '+(error.message||'Probeer opnieuw')); await dscNY27Load();}
  } finally { dscNY27Busy=false; if(session?.user && profile) renderMine(); dscNY27RenderMember(); }
}
async function dscNY27RenderAdmin() {
  const box=$('#dscNY27Admin'); const owner=session?.user?.id;
  if (!box) return;
  if (!isAdmin || !owner) { box.hidden=true; box.replaceChildren(); return; }
  box.hidden=false; box.innerHTML=dscNY27Markup();
  const status=document.createElement('p'); status.className='ny27-status'; status.textContent='Aanmeldingen laden…'; box.appendChild(status);
  let response;
  try { response=await supabaseClient.rpc('dsc_ny27_admin'); } catch(error){response={error};}
  if (!isAdmin || session?.user?.id!==owner || !box.contains(status)) return;
  if (response.error || !response.data) { status.textContent='Gratis inschrijvingen nog niet beschikbaar. Voer de SQL-update uit.'; return; }
  const data=response.data;
  status.textContent=(data.cancelled?'GEANNULEERD · ':'')+`${Number(data.count||0)} deelnemers · Geen limiet · Geen reservelijst`;
  const title=document.createElement('strong'); title.textContent='Aangemeld:'; box.appendChild(title);
  if (data.names?.length) {
    const list=document.createElement('ol');list.className='ny27-names';
    for (const name of data.names) { const li=document.createElement('li');li.textContent=String(name);list.appendChild(li); }
    box.appendChild(list);
  } else {const p=document.createElement('p');p.className='ny27-info';p.textContent='Nog niemand aangemeld.';box.appendChild(p);}
  const refresh=document.createElement('button');refresh.className='ny27-action';refresh.type='button';refresh.textContent='Aanmeldingen vernieuwen';refresh.onclick=dscNY27RenderAdmin;box.appendChild(refresh);
  if(data.open && !data.cancelled && dscNY27Upcoming()){
    const cancel=document.createElement('button');cancel.className='ny27-action';cancel.type='button';cancel.textContent='Evenement annuleren';
    cancel.onclick=async()=>{if(!isAdmin || session?.user?.id!==owner || !confirm('Nieuwjaarsbootcamp annuleren? Er wordt geen trainingstegoed teruggegeven, want de deelname is gratis.'))return;
      cancel.disabled=true;try{const {error}=await supabaseClient.rpc('dsc_ny27_admin_cancel');if(error)throw error;toast('Nieuwjaarsbootcamp geannuleerd');await dscNY27LoadAndRender();await dscNY27RenderAdmin();}catch(e){toast(e.message||'Annuleren mislukt');}finally{cancel.disabled=false;}};
    box.appendChild(cancel);
  }
}



/* =========================
   PROFIEL
========================= */

async function loadProfile() {
  const owner = session?.user?.id;
  if (!owner) return false;
  const { data, error } = await supabaseClient
    .from('profiles')
    .select('id,name,email,rides,is_admin,credit_expires_at')
    .eq('id', owner)
    .single();

  if (session?.user?.id !== owner || isPasswordRecovery) return false;
  if (error || !data) {
    console.error(error);
    toast('Profiel kon niet worden geladen');
    return false;
  }

  profile = data;
  isAdmin = !!data.is_admin;

  if (
    profile.credit_expires_at &&
    Number(profile.rides || 0) > 0 &&
    new Date(profile.credit_expires_at) < new Date()
  ) {
    const { error: expireError } = await supabaseClient
      .from('profiles')
      .update({ rides: 0 })
      .eq('id', owner);

    if (session?.user?.id !== owner || isPasswordRecovery) return false;
    if (expireError) {
      console.error(
        'Verlopen tegoed op 0 zetten mislukt:',
        expireError
      );
    } else {
      profile.rides = 0;
    }
  }
  return true;
}


/* =========================
   LESSEN + INSCHRIJVINGEN
========================= */

async function loadData(options = {}) {
  const owner = session?.user?.id;
  if (!owner) return;
  const today = new Date().toISOString().slice(0, 10);

  const [
    lessonResult,
    bookingResult,
    waitlistResult,
    announcementResult,
    trialLessonResult
  ] = await Promise.all([
    supabaseClient.rpc('get_lessons_with_counts'),

    supabaseClient
      .from('bookings')
      .select('lesson_id')
      .eq('user_id', session.user.id),

    supabaseClient
      .from('waitlist')
      .select('lesson_id')
      .eq('user_id', session.user.id),

    options.deferOptional ? Promise.resolve({ data: [], error: null }) : supabaseClient
      .from('announcements')
      .select('title,message,starts_at,ends_at,active,created_at')
      .eq('active', true)
      .lte('starts_at', today)
      .or(`ends_at.is.null,ends_at.gte.${today}`)
      .order('created_at', { ascending: false })
      .limit(1),

    supabaseClient
      .from('trial_lessons')
      .select('id,name,trial_date,trial_time')
      .gte('trial_date', today)
      .order('trial_date', { ascending: true })
  ]);

  if (session?.user?.id !== owner || isPasswordRecovery) return;
  if (options.strict && [lessonResult, bookingResult, waitlistResult, trialLessonResult].some(r => r.error)) {
    throw new Error('Trainingen of inschrijvingen konden niet worden geladen.');
  }

  if (lessonResult.error) {
    console.error(lessonResult.error);
    lessons = [];
  } else {
    lessons = (lessonResult.data || []).filter(l => !dscNY27IsLesson(l));
  }

  if (bookingResult.error) {
    console.error(bookingResult.error);
    myBookings = [];
  } else {
    myBookings = (bookingResult.data || []).map(x => x.lesson_id);
  }

  if (waitlistResult.error) {
    console.error(waitlistResult.error);
    myWaitlist = [];
  } else {
    myWaitlist = (waitlistResult.data || []).map(x => x.lesson_id);
  }

  if (trialLessonResult.error) {
    console.error(trialLessonResult.error);
    trialLessons = [];
  } else {
    trialLessons = trialLessonResult.data || [];
  }

  if (options.deferOptional) {
    dscNY27Load().then(() => {
      if (session?.user?.id === owner && profile?.id === owner && !isPasswordRecovery) {
        dscNY27RenderMember();
      }
    }).catch(error => console.error('Nieuwjaarsbootcamp laden:', error));
  } else {
    await dscNY27Load();
  }
  if (session?.user?.id !== owner || isPasswordRecovery) return;

  const announcementBox = $('#announcementBox');

  if (announcementBox) {
    if (announcementResult.error) {
      console.error(
        'Mededeling ophalen mislukt:',
        announcementResult.error
      );

      announcementBox.classList.add('hidden');

    } else if (
      announcementResult.data &&
      announcementResult.data.length > 0
    ) {
      const announcement = announcementResult.data[0];

      if ($('#announcementTitle')) {
        $('#announcementTitle').textContent = announcement.title;
      }

      if ($('#announcementMessage')) {
        $('#announcementMessage').textContent = announcement.message;
      }

      announcementBox.classList.remove('hidden');

    } else {
      announcementBox.classList.add('hidden');
    }
  }
}


/* =========================
   SCHERMEN
========================= */

function showLogin() {
  dscNY27State=null; dscNY27Owner=null; dscNY27Request++;
  $('#dscNY27Lessons')?.replaceChildren();
  $('#dscNY27Admin')?.replaceChildren();
  $('#dscNY27Mine')?.remove();
  if (isPasswordRecovery) {
    showPasswordRecovery();
    return;
  }

  $('#loginView')?.classList.remove('hidden');
  $('#appView')?.classList.add('hidden');
  $('#adminView')?.classList.add('hidden');
  $('#resetPasswordView')?.classList.add('hidden');
  $('#logoutBtn')?.classList.add('hidden');
}


function showHomeScreenTip() {
  let tipAlreadySeen = false;
  try { tipAlreadySeen = localStorage.getItem('homeScreenTipSeen'); } catch (_) {}

  if (tipAlreadySeen) return;

  setTimeout(() => {
    const message =
`\u{1f4f1} Zet DiegoSportCoach op je beginscherm

Zo heb je de app altijd snel bij de hand.

iPhone:
Safari \u{2192} Delen \u{2192} Zet op beginscherm \u{2192} Voeg toe.

Android:
Chrome \u{2192} \u{22ee} \u{2192} Toevoegen aan startscherm / App installeren.

Lukt het niet? Vraag Diego voor of na de training even om hulp. \u{1f44d}`;

    alert(message);

    try { localStorage.setItem('homeScreenTipSeen', 'yes'); } catch (_) {}
  }, 500);
}


function showApp() {
  if (isPasswordRecovery) {
    showPasswordRecovery();
    return;
  }

  $('#loginView')?.classList.add('hidden');
  $('#resetPasswordView')?.classList.add('hidden');
  $('#appView')?.classList.remove('hidden');
  $('#adminView')?.classList.add('hidden');
  $('#logoutBtn')?.classList.remove('hidden');

  dscStatsGeladenVoor = null;
  showHomeScreenTip();

  const adminButton = $('#adminTabBtn');

  if (adminButton) {
    adminButton.classList.toggle('hidden', !isAdmin);
  }

  render();
}


// Eén initialisatie per gebruiker. De inlogrespons bevat de sessie al.
let dscRefreshTask = null;
let dscRefreshOwner = null;
let dscSignInBusy = false;
let dscAuthGeneration = 0;
let dscLoyaltyMembers = {};
let dscLoyaltyRequestGeneration = 0;
const dscLoyaltyDeleting = new Set();
function dscAuthMessage(message, isError = false, reload = false) {
  const el = $('#authMsg');
  if (!el) return;
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.textContent = message;
  el.classList.toggle('hidden', !message);
  el.style.color = isError ? '#a32424' : '';
  if (reload) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'secondary';
    retry.style.cssText = 'display:block;margin:10px auto 0';
    retry.textContent = 'App opnieuw laden';
    retry.onclick = () => window.location.reload();
    el.appendChild(retry);
  }
}
function dscClearUserData() {
  profile = null;
  isAdmin = false;
  lessons = [];
  trialLessons = [];
  myBookings = [];
  myWaitlist = [];
  dscNY27State = null;
  dscNY27Owner = null;
  dscNY27Request++;
  dscLoyaltyRequestGeneration++;
  dscLoyaltyMembers = {};
  const loyaltyBox = $('#dscLoyaltyRequests');
  if (loyaltyBox) loyaltyBox.textContent = '';
}

async function refreshSession(knownSession) {
  if (isPasswordRecovery) {
    showPasswordRecovery();
    return false;
  }
  const generation = dscAuthGeneration;
  let candidate = knownSession;
  if (candidate === undefined) {
    if (dscRefreshTask) return dscRefreshTask;
    try {
      const { data, error } = await supabaseClient.auth.getSession();
      if (error) throw error;
      if (generation !== dscAuthGeneration || dscSignInBusy) return false;
      candidate = session || data.session;
    } catch (error) {
      if (generation === dscAuthGeneration && !dscSignInBusy) {
        dscAuthMessage('Sessie ophalen mislukt. Probeer opnieuw in te loggen.', true);
      }
      console.error('Sessie ophalen:', error);
      return false;
    }
  }
  if (isPasswordRecovery) { showPasswordRecovery(); return false; }
  if (!candidate?.user?.id) {
    if (session) return false;
    dscClearUserData();
    showLogin();
    return false;
  }

  const owner = candidate.user.id;
  if (dscRefreshTask && dscRefreshOwner === owner) return dscRefreshTask;
  session = candidate;
  dscRefreshOwner = owner;
  const task = (async () => {
    try {
      if (profile?.id !== owner) dscClearUserData();
      dscAuthMessage('Ingelogd. Je profiel wordt opgehaald…');
      const profileLoaded = await loadProfile();
      if (session?.user?.id !== owner || isPasswordRecovery) return false;
      if (!profileLoaded) throw new Error('Je profiel kon niet worden geladen.');
      dscAuthMessage('Je trainingen worden opgehaald…');
      await loadData({ strict: true, deferOptional: true });
      if (session?.user?.id !== owner || isPasswordRecovery) return false;
      showApp();
      dscAuthMessage('');
      updateWeather();
      return true;
    } catch (error) {
      console.error('App laden:', error);
      if (session?.user?.id === owner && !isPasswordRecovery) {
        dscAuthMessage('Inloggen gelukt, maar de app kon niet worden geladen. ' +
          (error.message || 'Probeer het opnieuw.'), true, true);
        toast('App laden mislukt. Probeer opnieuw.');
      }
      return false;
    }
  })();
  dscRefreshTask = task;
  try {
    return await task;
  } finally {
    if (dscRefreshTask === task) {
      dscRefreshTask = null;
      dscRefreshOwner = null;
    }
  }
}
setInterval(updateWeather, 15 * 60 * 1000);
async function updateWeather() {
  if (!session || isPasswordRecovery) return;

  const temp = document.getElementById("dscWeatherTemp");
  const desc = document.getElementById("dscWeatherDescription");
  const details = document.getElementById("dscWeatherDetails");

  if (!temp || !desc || !details) return;

  try {
    const { data, error } = await supabaseClient.functions.invoke("get-weather");

    if (error || !data || data.error) {
      throw new Error("Weer niet beschikbaar");
    }

    temp.textContent = Math.round(data.temperature) + "°C";
    desc.textContent = data.condition;
    details.textContent =
      "💨 " + Math.round(data.wind) +
      " km/u | 💧 " + data.rain + " mm";
const updated = document.createElement("div");
updated.style.cssText =
  "font-size:11px;color:#ff7900;margin-top:8px;line-height:1.5;text-align:center;";

updated.textContent = "Bijgewerkt om " +
  new Date().toLocaleTimeString("nl-NL", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Amsterdam"
  });

const refresh = document.createElement("div");
refresh.style.cssText = "font-size:10px;color:#bbb;";
refresh.textContent = "Elke 15 min. vernieuwd";

details.append(updated, refresh);
  } catch (error) {
    temp.textContent = "--°C";
    desc.textContent = "Weer tijdelijk niet beschikbaar";
    details.textContent = "De Vink - Leiden/Voorschoten";
  }
}
/* =========================
   ACCOUNT AANMAKEN
========================= */

async function signUp() {
  const name = $('#nameInput')?.value.trim();
  const email = $('#emailInput')?.value.trim().toLowerCase();
  const password = $('#passwordInput')?.value || '';

  if (!name || !email || password.length < 6) {
    toast('Vul naam, e-mail en minimaal 6 tekens wachtwoord in');
    return;
  }

  const { data, error } = await supabaseClient.auth.signUp({
    email,
    password,
    options: {
      data: {
        name
      },
      emailRedirectTo:
        'https://diegosportcoachleiden.github.io/diegosportcoach-app/'
    }
  });

  if (error) {
    toast(error.message);
    return;
  }

  if (!data.session) {
    const authMsg = $('#authMsg');

    if (authMsg) {
      authMsg.textContent =
        'Account aangemaakt. Check je e-mail en druk op de bevestigingslink. Daarna kun je inloggen.';

      authMsg.classList.remove('hidden');
    }
  } else {
    await refreshSession();
  }
}


/* =========================
   INLOGGEN
========================= */

async function signIn() {
  if (dscSignInBusy) return;
  const email = $('#emailInput')?.value.trim().toLowerCase();
  const password = $('#passwordInput')?.value || '';
  const button = $('#loginBtn');
  if (!email || !password) {
    dscAuthMessage('Vul e-mail en wachtwoord in.', true);
    toast('Vul e-mail en wachtwoord in');
    return;
  }

  dscSignInBusy = true;
  dscAuthGeneration++;
  if (button) { button.disabled = true; button.textContent = 'Bezig met inloggen…'; }
  dscAuthMessage('Verbinding maken…');
  const slowTimer = setTimeout(() => {
    if (dscSignInBusy) dscAuthMessage('Dit duurt langer dan normaal. De verbinding wordt nog gecontroleerd.');
  }, 12000);
  const recoveryTimer = setTimeout(() => {
    if (dscSignInBusy) dscAuthMessage('De verbinding reageert niet. Je kunt de app opnieuw laden.', true, true);
  }, 35000);

  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (!data?.session) throw new Error('Er is geen actieve sessie ontvangen.');
    // Gebruik direct de bevestigde sessie, zonder extra getSession-aanroep.
    await refreshSession(data.session);
  } catch (error) {
    console.error('Inloggen mislukt:', error);
    const message = error?.message || 'Onbekende verbindingsfout.';
    dscAuthMessage('Inloggen mislukt: ' + message, true);
    toast('Inloggen mislukt: ' + message);
  } finally {
    clearTimeout(slowTimer);
    clearTimeout(recoveryTimer);
    dscSignInBusy = false;
    if (button) { button.disabled = false; button.textContent = 'Inloggen'; }
  }
}


async function forgotPassword() {
  const email = $('#emailInput')?.value.trim();

  if (!email) {
    toast('Vul eerst je e-mailadres in');
    return;
  }

  const { error } = await supabaseClient.auth.resetPasswordForEmail(
    email,
    {
      redirectTo:
        'https://diegosportcoachleiden.github.io/diegosportcoach-app/'
    }
  );

  if (error) {
    toast('Resetlink versturen mislukt: ' + error.message);
    return;
  }

  toast('Resetlink verstuurd! Controleer je e-mail.');
}


async function saveNewPassword() {
  const password = $('#newPasswordInput')?.value || '';
  const button = $('#saveNewPasswordBtn');

  if (button?.disabled) return;

  if (password.length < 6) {
    toast('Wachtwoord moet minimaal 6 tekens zijn');
    return;
  }

  if (button) button.disabled = true;

  try {
    const { error } = await supabaseClient.auth.updateUser({ password });

    if (error) {
      toast('Wachtwoord wijzigen mislukt: ' + error.message);
      return;
    }

    // Houd de resetpagina vast tijdens USER_UPDATED en SIGNED_OUT.
    const { error: signOutError } = await supabaseClient.auth.signOut();

    if (signOutError) {
      toast('Wachtwoord gewijzigd, maar uitloggen mislukt: ' + signOutError.message);
      return;
    }

    isPasswordRecovery = false;
    session = null;
    profile = null;
    isAdmin = false;

    if ($('#newPasswordInput')) $('#newPasswordInput').value = '';
    if ($('#passwordInput')) $('#passwordInput').value = '';

    showLogin();
    toast('Wachtwoord gewijzigd! Log in met je nieuwe wachtwoord.');
  } catch (error) {
    console.error(error);
    toast('Er ging iets mis. Probeer het opnieuw.');
  } finally {
    if (button) button.disabled = false;
  }
}

/* =========================
   UITLOGGEN
========================= */

async function signOut() {
  await supabaseClient.auth.signOut();

  session = null;
  profile = null;
  isAdmin = false;

  showLogin();
}


/* =========================
   APP TONEN
========================= */


let dscStatsGeladenVoor = null;

async function laadSportprestaties() {
  if (!profile?.id || dscStatsGeladenVoor === profile.id) return;
  $('#dscTotaalTrainingen').textContent = "–";
  $('#dscMotivatieTekst').textContent = "Jouw prestaties worden geladen...";
  $('#dscMotivatieBalk').style.width = "0%";

  const gebruikerId = profile.id;
  dscStatsGeladenVoor = gebruikerId;

  const { data, error } = await supabaseClient.rpc(
    'dsc_my_training_totals'
  );

  if (profile?.id !== gebruikerId) return;

  if (error) {
    console.error('Sportprestaties ophalen mislukt:', error);
    dscStatsGeladenVoor = null;
    $('#dscMotivatieTekst').textContent = 'Sportprestaties ophalen mislukt.';
    return;
  }

  const resultaat = Array.isArray(data) ? data[0] : data;
  const totaal = Number(resultaat?.totaal_trainingen || 0);
  const volgendeMijlpaal = (Math.floor(totaal / 25) + 1) * 25;

  const teller = $('#dscTotaalTrainingen');
  const tekst = $('#dscMotivatieTekst');
  const balk = $('#dscMotivatieBalk');

  if (teller) teller.textContent = totaal;

  if (tekst) {
    tekst.textContent = totaal === 0
      ? 'Jouw sportieve avontuur begint hier! 💪'
      : `Geweldig bezig! Nog ${volgendeMijlpaal - totaal} trainingen tot de ${volgendeMijlpaal}! 💪`;
  }

  if (balk) {
    balk.style.width = `${((totaal % 25) / 25) * 100}%`;
  }
}

function render() {
  if (!profile) return;
laadSportprestaties();
  const welcomeName = $('#welcomeName');

  if (welcomeName) {
    welcomeName.textContent =
      'Hoi ' +
      (profile.name || 'sportieveling').split(' ')[0] +
      '!';
  }

  const ridesCount = $('#ridesCount');

  if (ridesCount) {
    ridesCount.textContent = profile.rides || 0;
  }

  const ticketCount = $('#ticketCount');

  if (ticketCount) {
    ticketCount.textContent =
      (profile.rides || 0) +
      ' training' +
      (Number(profile.rides) === 1 ? '' : 'en');
  }

  const expiryEl = $('#creditExpiry');

  if (expiryEl) {
    if (
      profile.credit_expires_at &&
      Number(profile.rides || 0) > 0
    ) {
      const expiryDate = new Date(profile.credit_expires_at);

      expiryEl.textContent =
        'Geldig t/m: ' +
        expiryDate.toLocaleDateString('nl-NL', {
          day: 'numeric',
          month: 'long',
          year: 'numeric'
        });
    } else {
      expiryEl.textContent = 'Geldig t/m: -';
    }
  }

  const ticketFill = $('#ticketFill');

  if (ticketFill) {
    ticketFill.style.width =
      Math.min(
        100,
        ((profile.rides || 0) / 12) * 100
      ) + '%';
  }

  renderLessons();
  renderMine();
  dscNY27RenderMember();
}


/* =========================
   LESSEN TONEN
========================= */

async function renderLessons() {
  const box = $('#lessenContent');

  if (!box) return;

  const now = new Date();

// Bepaal de maandag van de huidige trainingsweek
const startOfWeek = new Date(now);
const day = now.getDay();

const daysSinceMonday =
  day === 0 && (now.getHours() > 11 ||
    (now.getHours() === 11 && now.getMinutes() >= 5))
    ? -1
    : day === 0 ? 6 : day - 1;

startOfWeek.setDate(now.getDate() - daysSinceMonday);
startOfWeek.setHours(0, 0, 0, 0);

// Zondag van die trainingsweek
const endOfWeek = new Date(startOfWeek);
endOfWeek.setDate(startOfWeek.getDate() + 13);
endOfWeek.setHours(23, 59, 59, 999);

// Alleen trainingen van die week
const displayLessons = lessons
  .filter(l => {
    const lessonStart = new Date(
      `${l.lesson_date}T${String(l.lesson_time).slice(0, 5)}:00`
    );

    return lessonStart >= startOfWeek && lessonStart <= endOfWeek;
  })
  .sort((a, b) => {
    const aTime = new Date(
      `${a.lesson_date}T${String(a.lesson_time).slice(0, 5)}:00`
    );

    const bTime = new Date(
      `${b.lesson_date}T${String(b.lesson_time).slice(0, 5)}:00`
    );

    return aTime - bTime;
  });

if (!displayLessons.length) {
  box.innerHTML = `
    <div class="card">
      <p>Er staan nog geen trainingen gepland.</p>
    </div>
  `;
  return;
}

   // Bepaal het begin van deze week (maandag)
  const dscWeekStart = new Date(startOfWeek);

  const dscNextWeek = new Date(dscWeekStart);
  dscNextWeek.setDate(dscNextWeek.getDate() + 7);

  const dscWeekAfter = new Date(dscWeekStart);
  dscWeekAfter.setDate(dscWeekAfter.getDate() + 14);

  // Verdeel de bestaande trainingen over de weken
  const dscLessonGroups = [
    {
      title: 'DEZE WEEK',
      lessons: displayLessons.filter(l => {
        const date = new Date(`${l.lesson_date}T12:00:00`);
        return date >= dscWeekStart && date < dscNextWeek;
      })
    },
    {
      title: 'VOLGENDE WEEK',
      lessons: displayLessons.filter(l => {
        const date = new Date(`${l.lesson_date}T12:00:00`);
        return date >= dscNextWeek && date < dscWeekAfter;
      })
    },
    {
      title: 'OVERIGE TRAININGEN',
      lessons: displayLessons.filter(l => {
        const date = new Date(`${l.lesson_date}T12:00:00`);
        return date < dscWeekStart || date >= dscWeekAfter;
      })
    }
  ];

  box.innerHTML = dscLessonGroups
    .filter(group => group.lessons.length > 0)
    .map(group => `
      <div class="card">

        ${
          group.title === 'DEZE WEEK'
            ? '<h2>Bootcamptrainingen</h2>'
            : ''
        }

        <p style="
          font-size:11px;
          font-weight:800;
          letter-spacing:1px;
          color:#888;
          margin-bottom:10px;
        ">
          ${group.title}
        </p>

        ${group.lessons.map(l => {

          const mine = myBookings.some(
            id => String(id) === String(l.id)
          );

          const waiting = myWaitlist.some(
            id => String(id) === String(l.id)
          );

          const trialsForLesson = trialLessons.filter(
            trial =>
              trial.trial_date === l.lesson_date &&
              String(trial.trial_time || '').slice(0, 5) ===
              String(l.lesson_time || '').slice(0, 5)
          );

          const normalCount = Number(l.booking_count || 0);
          const trialCount = trialsForLesson.length;
          const count = normalCount + trialCount;

          const maxParticipants =
            Number(l.max_participants || 0);

          const full = count >= maxParticipants;

          const lessonStarted =
            new Date(
              `${l.lesson_date}T${String(l.lesson_time).slice(0, 5)}:00`
            ) <= now;

          const availablePlaces =
            Math.max(0, maxParticipants - count);

          return `
            <div class="lesson">

              <div>

                <h3>
                  ${esc(fmtDate(l.lesson_date))}
                  ·
                  ${esc(String(l.lesson_time).slice(0, 5))}
                </h3>

                <div class="meta">
                  📍 ${esc(l.location)}
                </div>

                ${
                  !lessonStarted
                    ? `
                      <span class="badge ${
                        mine
                          ? 'mine'
                          : waiting || full
                          ? 'full'
                          : ''
                      }">
                        ${
                          mine
                            ? 'Ingeschreven'
                            : waiting
                            ? 'Op reservelijst'
                            : full
                            ? 'Vol — zet je op de reservelijst'
                            : `Nog ${availablePlaces} plekken`
                        }
                      </span>
                      ${[
                        '2026-12-25 09:00',
                        '2026-12-26 09:00',
                        '2026-12-27 10:00'
                      ].includes(`${l.lesson_date} ${String(l.lesson_time).slice(0, 5)}`) ? `
                        <div style="font-size:13px;font-weight:700;color:#a34f16;line-height:1.4;margin-top:8px;">
                          Minimaal 6 deelnemers, anders gaat de les niet door.
                        </div>
                      ` : ''}
                    `
                    : ''
                }

              </div>
<button
  type="button"
  data-attendees="${esc(String(l.id))}"
  data-attendee-count="${count}"
  style="
    display:block;
    margin-top:12px;
    border:0;
    background:none;
    color:#d96b00;
    font-weight:700;
    cursor:pointer;
    padding:4px 0;
    text-align:left;
  "
>
 👥 Bekijk deelnemers (${count})
</button>

<div
  data-attendees-list="${esc(String(l.id))}"
  class="hidden"
  style="
    margin-top:8px;
    padding:12px;
    background:#f5f5f5;
    border-radius:10px;
    font-size:14px;
  "
></div>

              <button
               class="dsc-book-btn ${
  lessonStarted
    ? 'dsc-closed'
    : mine
    ? 'dsc-cancel'
    : waiting || full
    ? 'dsc-reserve'
    : 'dsc-signup'
}"

                data-book="${l.id}"
                type="button"
                ${lessonStarted ? 'disabled' : ''}
              >
                ${
                  lessonStarted
                    ? 'Gesloten'
                    : mine
                    ? 'Afmelden'
                    : waiting
                    ? 'Van reservelijst'
                    : full
                    ? 'Reservelijst'
                    : 'Inschrijven'
                }
              </button>

            </div>
          `;

        }).join('')}

      </div>
    `).join('');


$$('[data-attendees]').forEach(button => {
  button.onclick = async () => {
    const id = button.dataset.attendees;
    const attendeeCount = button.dataset.attendeeCount ?? button.textContent.match(/\((\d+)\)/)?.[1] ?? "0";
    const setAttendeeLabel = (opened) => {
      button.textContent = `👥 ${opened ? "Verberg" : "Bekijk"} deelnemers (${attendeeCount})`;
    };

    const listBox = $$('[data-attendees-list]')
      .find(el => el.dataset.attendeesList === id);

    if (!listBox) return;

    if (!listBox.classList.contains('hidden')) {
      listBox.classList.add('hidden');
      setAttendeeLabel(false);
      return;
    }

    button.disabled = true;
    listBox.classList.remove('hidden');
    setAttendeeLabel(true);
    listBox.textContent = 'Deelnemers laden...';

    try {
      const { data, error } = await supabaseClient.rpc(
        'get_lesson_attendee_names',
        { p_lesson_id: String(id) }
      );

      if (error) throw error;

      const lesson = lessons.find(l => String(l.id) === String(id));

const trialNames = lesson
  ? trialLessons
      .filter(trial =>
        trial.trial_date === lesson.lesson_date &&
        String(trial.trial_time || '').slice(0, 5) ===
        String(lesson.lesson_time || '').slice(0, 5)
      )
      .map(trial => `${trial.name} (proefles)`)
  : [];

const names = [
  ...(data || []).map(row => row.participant_name),
  ...trialNames
];

      listBox.innerHTML = names.length
        ? names.map(name =>
            `<div style="padding:4px 0;">👤 ${esc(name)}</div>`
          ).join('')
        : 'Nog geen deelnemers ingeschreven.';

      setAttendeeLabel(true);

    } catch (error) {
      console.error(error);
      listBox.textContent =
        'Deelnemers ophalen mislukt.';
    } finally {
      button.disabled = false;
    }
  };
});

  $$('[data-book]').forEach(button => {
    button.onclick = async () => {
      const id = button.dataset.book;

      const mine = myBookings.some(
        bookingId => String(bookingId) === String(id)
      );

      const waiting = myWaitlist.some(
        waitId => String(waitId) === String(id)
      );

      if (mine) {
        await toggleBooking(id);
        return;
      }

      if (waiting) {
        await toggleWaitlist(id);
        return;
      }

      const lesson = lessons.find(
        l => String(l.id) === String(id)
      );

      if (!lesson) {
        toast('Training niet gevonden');
        return;
      }

      const trialCount = trialLessons.filter(
        trial =>
          trial.trial_date === lesson.lesson_date &&
          String(trial.trial_time || '').slice(0, 5) ===
            String(lesson.lesson_time || '').slice(0, 5)
      ).length;

      const full =
        Number(lesson.booking_count || 0) + trialCount >=
        Number(lesson.max_participants || 0);

      if (full) {
        await toggleWaitlist(id);
      } else {
        await toggleBooking(id);
      }
    };
  });
}

/* =========================
   INSCHRIJVEN / UITSCHRIJVEN
========================= */

async function toggleBooking(id) {
  const mine = myBookings.some(
    bookingId => String(bookingId) === String(id)
  );

  const lesson = lessons.find(
    l => String(l.id) === String(id)
  );

  if (!lesson) {
    toast('Training niet gevonden');
    return;
  }

  if (
    !mine &&
    profile.credit_expires_at &&
    new Date(profile.credit_expires_at) < new Date()
  ) {
    toast('Je trainingstegoed is verlopen');
    return;
  }

  if (!mine && Number(profile.rides || 0) <= 0) {
    toast('Je hebt geen trainingstegoed meer');
    return;
  }

  const lessonStart = new Date(
    `${lesson.lesson_date}T${String(lesson.lesson_time).slice(0, 5)}:00`
  );

  const now = new Date();

  const dayBefore = new Date(lessonStart);
  dayBefore.setDate(dayBefore.getDate() - 1);
  dayBefore.setHours(21, 0, 0, 0);

  const sameDayStart = new Date(lessonStart);
  sameDayStart.setHours(16, 0, 0, 0);

  const day = lessonStart.getDay();

  const isWeekend =
    day === 0 ||
    day === 6;

  const isFridayMorning =
    day === 5 &&
    lessonStart.getHours() === 9;

  let cancellationCostsCredit = false;

  if (isWeekend || isFridayMorning) {
    cancellationCostsCredit = now >= dayBefore;
  } else {
    cancellationCostsCredit =
      now.toDateString() === lessonStart.toDateString() &&
      now > sameDayStart;
  }

  if (mine && cancellationCostsCredit) {
    const confirmed = confirm(
      'Let op: de kosteloze afmeldtijd is voorbij. ' +
      'Als je nu uitschrijft, ben je deze training en het gebruikte trainingstegoed kwijt. ' +
      'Weet je zeker dat je wilt uitschrijven?'
    );

    if (!confirmed) return;
  }

  const trialCount = trialLessons.filter(
    trial =>
      trial.trial_date === lesson.lesson_date &&
      String(trial.trial_time || '').slice(0, 5) ===
        String(lesson.lesson_time || '').slice(0, 5)
  ).length;

  const count =
    Number(lesson.booking_count || 0) +
    trialCount;

  const full =
    count >= Number(lesson.max_participants || 0);

  let action;

  if (mine) {
    action = 'cancel_booking';
  } else if (full) {
    action = 'join_waitlist';
  } else {
    action = 'book_lesson';
  }

  const { error } = await supabaseClient.rpc(
    action,
    {
      p_lesson_id: id
    }
  );

  if (error) {
    toast(error.message);
    return;
  }

 if (mine) {
  toast('Je bent uitgeschreven');
} else if (full) {
  toast('Je staat op de reservelijst');
} else {
  const remainingCredit = Number(profile.rides || 0) - 1;

  if (remainingCredit <= 0) {
    toast(`\u{26a0}\u{fe0f} Je bent ingeschreven voor ${fmtDate(lesson.lesson_date)} om ${String(lesson.lesson_time).slice(0, 5)} - ${lesson.location}. Dit was je laatste trainingstegoed.`);
  } else {
    toast(`\u{2705} Je bent ingeschreven voor ${fmtDate(lesson.lesson_date)} om ${String(lesson.lesson_time).slice(0, 5)} - ${lesson.location}`);
  }
}

  await loadProfile();
  await loadData();

  render();
}


async function toggleWaitlist(id) {
  const waiting = myWaitlist.some(
    waitId => String(waitId) === String(id)
  );
if (!waiting && Number(profile?.rides || 0) <= 0) {
  toast('Je hebt geen trainingstegoed. Je kunt niet op de reservelijst.');
  return;
}
  const { error } = await supabaseClient.rpc(
    waiting
      ? 'cancel_waitlist'
      : 'join_waitlist',
    {
      p_lesson_id: id
    }
  );

  if (error) {
    toast(error.message);
    return;
  }

  if (waiting) {
    toast('Van reservelijst verwijderd');
  } else {
    const { data: waitlistRows, error: waitlistError } =
      await supabaseClient
        .from('waitlist')
        .select('user_id, created_at')
        .eq('lesson_id', id)
        .order('created_at', { ascending: true });

    if (waitlistError) {
      toast('\u{23f3} Je staat op de reservelijst');
    } else {
      const position =
        (waitlistRows || []).findIndex(
          row =>
            String(row.user_id) ===
            String(session.user.id)
        ) + 1;

      if (position > 0) {
        toast(`\u{23f3} Je staat op reserveplek ${position}`);
      } else {
        toast('\u{23f3} Je staat op de reservelijst');
      }
    }
  }

  await loadProfile();
  await loadData();

  render();
}


/* =========================
   MIJN TRAININGEN
========================= */

function renderMine() {
  const box = $('#mijn');

  if (!box) return;

const mine = lessons.filter(l => {
  const lessonStart = new Date(
    `${l.lesson_date}T${String(l.lesson_time).slice(0, 5)}:00`
  );

  return (
    lessonStart > new Date() &&
    myBookings.some(
      id => String(id) === String(l.id)
    )
  );
});

  box.innerHTML = `
    <div class="card">

      <h2>Mijn trainingen</h2>

      ${
        mine.length
          ? mine.map(l => {
              const lessonStart = new Date(
                `${l.lesson_date}T${String(l.lesson_time).slice(0, 5)}:00`
              );

              const day = lessonStart.getDay();
              const isWeekend = day === 0 || day === 6;
              const isFriday = day === 5;
              const lessonStarted = lessonStart <= new Date();

              let cancelText = '';

              if (isWeekend || isFriday) {
                const deadline = new Date(lessonStart);
                deadline.setDate(deadline.getDate() - 1);

                const dayNames = [
                  'zondag', 'maandag', 'dinsdag',
                  'woensdag', 'donderdag',
                  'vrijdag', 'zaterdag'
                ];

                cancelText =
                  `🟢 Kosteloos afmelden tot ${dayNames[deadline.getDay()]} 21:00`;
              } else {
                cancelText =
                  '🟢 Kosteloos afmelden tot 16:00 op de trainingsdag';
              }

              return `
                <div class="lesson">

                  <div>
                    <h3>
                      ${
                        l.lesson_date === new Date().toLocaleDateString('en-CA')
                          ? '🔥 VANDAAG'
                          : esc(fmtDate(l.lesson_date))
                      }
                      · ${esc(String(l.lesson_time).slice(0, 5))}
                    </h3>

                    <div class="meta">
                      📍 ${esc(l.location)}
                    </div>

                    <div class="meta">
                      ${cancelText}
                    </div>

                    <span class="badge mine">
                      Ingeschreven
                    </span>
                  </div>

                  <button
                    class="dsc-book-btn dsc-cancel"
                    data-mine-cancel="${esc(String(l.id))}"
                    type="button"
                    ${lessonStarted ? 'disabled' : ''}
                  >
                    ${lessonStarted ? 'Gesloten' : 'Afmelden'}
                  </button>

                </div>
              `;
            }).join('')

          : `
            <div style="text-align:center;padding:22px 10px;">

              <div style="font-size:30px;margin-bottom:12px;">
                🗓️
              </div>

              <p>
                ${dscNY27Upcoming() && dscNY27Owner === session?.user?.id && dscNY27State?.registered && !dscNY27State.cancelled ? "Je hebt verder geen reguliere trainingen gepland." : "Je bent nog niet ingeschreven voor een training."}
              </p>

              <button
                id="mineViewLessonsBtn"
                class="primary"
                type="button"
                style="margin-top:12px;"
              >
                Bekijk de lessen
              </button>

            </div>
          `
      }

    </div>
  `;

  // Naar het lessenoverzicht
  const viewLessonsBtn = box.querySelector(
    '#mineViewLessonsBtn'
  );

  if (viewLessonsBtn) {
    viewLessonsBtn.onclick = () => {
      const lessonsTab = Array.from(
        document.querySelectorAll('#appView .tab')
      ).find(
        tab => tab.textContent.trim().toLowerCase().includes('lessen')
      );

      if (lessonsTab) {
        lessonsTab.click();
      }
    };
  }

  // Afmelden via de bestaande boekingsfunctie
  box.querySelectorAll('[data-mine-cancel]').forEach(button => {
    button.onclick = async () => {
      const id = button.dataset.mineCancel;

      button.disabled = true;

      try {
        await toggleBooking(id);
      } finally {
        button.disabled = false;
      }
    };
  });
}


/* =========================
   RITTENKAART AANVRAGEN
========================= */

// Eindejaarsactie 2026: Nederlandse kalenderdatum, onafhankelijk van de apparaattijdzone.
function dscYearEndPromoActive(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now);
  const part = type => parts.find(p => p.type === type).value;
  const date = `${part('year')}-${part('month')}-${part('day')}`;
  return date >= '2026-12-16' && date <= '2026-12-31';
}

function dscRenderYearEndPromo() {
  const active = dscYearEndPromoActive();
  const banner = $('#dscYearEndPromo');
  if (banner) banner.hidden = !active;
  const labels = {
    dscBuy5Title: active ? '5 + 1 training GRATIS' : '5 trainingen',
    dscBuy5Subtitle: active ? '6 trainingen · € 10,83 per training' : '€ 13 per training',
    dscBuy12Title: active ? '12 + 1 training GRATIS' : '12 trainingen',
    dscBuy12Subtitle: active ? '13 trainingen · € 8,08 per training' : '€ 8,75 per training'
  };
  for (const [id, label] of Object.entries(labels)) {
    const el = document.getElementById(id);
    if (el) el.textContent = label;
  }
}

function dscLoyaltyPrice(rides) {
  return Number(rides) === 25 ? 210 : Number(rides) === 50 ? 400 : null;
}

async function requestRideCard(rides) {
  const owner = session?.user?.id;
  if (!owner || ![1, 5, 12, 25, 50].includes(Number(rides))) return false;
  if (Number(rides) === 1) {
    window.location.href =
      'https://betaalverzoek.rabobank.nl/betaalverzoek/?id=pxnbV_fjTNi3UrUkhqZ0Yg';

    return true;
  }

  const { error } = await supabaseClient
    .from('ride_requests')
    .insert({
      user_id: owner,
      rides: Number(rides)
    });

  if (session?.user?.id !== owner) return false;
  if (error) {
    toast('Aanvraag niet verzonden: ' + error.message);
    return false;
  }

  const buyMsg = $('#buyMsg');
  const message = dscLoyaltyPrice(rides) !== null
    ? `Aanvraag voor ${rides} trainingen (€ ${dscLoyaltyPrice(rides)}) verzonden. Je wordt doorgestuurd naar het betaalverzoek. Na betaling wordt je tegoed verwerkt en is het 18 maanden geldig.`
    : dscYearEndPromoActive() && [5, 12].includes(Number(rides))
      ? `Aanvraag voor ${rides} + 1 gratis training verzonden. Na betaling wordt het tegoed verwerkt.`
      : `Aanvraag voor ${rides} bootcamptrainingen tegoed is verzonden`;

  if (buyMsg) {
    buyMsg.textContent = message;
    buyMsg.classList.remove('hidden');
  }
  if (dscLoyaltyPrice(rides) !== null) toast('Aanvraag loyaliteitstegoed verzonden!');
  return true;
}


/* =========================
   BEHEER
========================= */

async function showAdmin() {
  if (!isAdmin) {
    toast('Geen beheerdersrechten');
    return;
  }

  $('#appView')?.classList.add('hidden');
  $('#adminView')?.classList.remove('hidden');

  await renderAdmin();
}


/* =========================
   TRAINING TOEVOEGEN
========================= */

async function addLesson() {
  const lesson_date = $('#lessonDate')?.value;
  const lesson_time = $('#lessonTime')?.value;
  const location = $('#lessonLocation')?.value.trim();
  const max_participants = Number($('#lessonMax')?.value);

  if(dscNY27IsSlot(lesson_date, lesson_time)){toast('Deze training is de gratis Nieuwjaarsbootcamp.');return;}

  if (
    !lesson_date ||
    !lesson_time ||
    !location ||
    !max_participants
  ) {
    toast('Vul alle velden in');
    return;
  }

  const { error } = await supabaseClient
    .from('lessons')
    .insert({
      lesson_date,
      lesson_time,
      location,
      max_participants
    });

  if (error) {
    toast(error.message);
    return;
  }

  if ($('#lessonLocation')) {
    $('#lessonLocation').value = '';
  }

  toast('Training toegevoegd');

  await loadData();
  await renderAdmin();
}


async function addTrialLesson() {
  const name = $('#trialName')?.value.trim();
  const date = $('#trialDate')?.value;
  const time = $('#trialTime')?.value;
  if(dscNY27IsSlot(date,time)){toast('Laat de deelnemer zich gratis aanmelden voor de Nieuwjaarsbootcamp.');return;}

  if (!name || !date || !time) {
    toast('Vul naam, datum en tijd in');
    return;
  }

  const { error } = await supabaseClient
    .from('trial_lessons')
    .insert({
      name,
      trial_date: date,
      trial_time: time
    });

  if (error) {
    console.error(error);
    toast('Proefles toevoegen mislukt');
    return;
  }

  $('#trialName').value = '';
  $('#trialDate').value = '';
  $('#trialTime').value = '19:30';

  toast('Proefles toegevoegd');

  await loadData();
  await renderAdmin();

  render();
}


async function deleteTrialLesson(id) {
  if (!isAdmin) {
    toast('Geen toegang');
    return;
  }

  const confirmed = confirm(
    'Weet je zeker dat je deze proefles wilt verwijderen?'
  );

  if (!confirmed) return;

  const { error } = await supabaseClient
    .from('trial_lessons')
    .delete()
    .eq('id', id);

  if (error) {
    console.error(error);
    toast('Proefles verwijderen mislukt');
    return;
  }

  toast('Proefles verwijderd');

  await loadData();
  await renderAdmin();

  render();
}


async function addWeekLessons() {
  await loadData();
  
  const maxParticipants = Number($('#weekMax')?.value || 16);

  const checkedDays = [
    ...document.querySelectorAll('.weekEnabled:checked')
  ];

  if (checkedDays.length === 0) {
    toast('Kies minimaal \u{e9}\u{e9}n trainingsdag');
    return;
  }

  // Eerstvolgende maandag bepalen
  const today = new Date();
  today.setHours(12, 0, 0, 0);

  const dayNumber = today.getDay();

  const daysUntilMonday =
    dayNumber === 0
      ? 1
      : 8 - dayNumber;

  const monday = new Date(today);
  monday.setDate(today.getDate() + daysUntilMonday);

  const newLessons = [];

  for (const checkbox of checkedDays) {
    const targetDay = Number(checkbox.dataset.day);
    const slot = checkbox.dataset.slot || '1';

    const timeInput = document.querySelector(
      `.weekTime[data-day="${targetDay}"][data-slot="${slot}"]`
    );

    if (!timeInput || !timeInput.value) {
      continue;
    }

    const lessonTime = timeInput.value;

    // Maandag = 1 ... zaterdag = 6, zondag = 0
    const offset =
      targetDay === 0
        ? 6
        : targetDay - 1;

    const date = new Date(monday);
    date.setDate(monday.getDate() + offset);

    const lessonDate =
      `${date.getFullYear()}-` +
      `${String(date.getMonth() + 1).padStart(2, '0')}-` +
      `${String(date.getDate()).padStart(2, '0')}`;

    const location =
      checkbox.dataset.location ||
      $('#weekLocation')?.value?.trim() ||
      'Station De Vink';

    if(dscNY27IsSlot(lessonDate,lessonTime)) continue;

    // Alleen dezelfde DATUM + TIJD geldt als dezelfde training
    const exists = lessons.some(lesson =>
      String(lesson.lesson_date) === lessonDate &&
      String(lesson.lesson_time).slice(0, 5) ===
        String(lessonTime).slice(0, 5)
    );

    if (exists) {
      continue;
    }

    // Voorkom dubbel binnen dezelfde klik
    const alreadyAdded = newLessons.some(lesson =>
      lesson.lesson_date === lessonDate &&
      String(lesson.lesson_time).slice(0, 5) ===
        String(lessonTime).slice(0, 5)
    );

    if (alreadyAdded) {
      continue;
    }

    newLessons.push({
      lesson_date: lessonDate,
      lesson_time: lessonTime,
      location: location,
      max_participants: maxParticipants
    });
  }

  if (newLessons.length === 0) {
    toast('Deze trainingen staan al ingepland voor de komende week');
    return;
  }

  const { error } = await supabaseClient
    .from('lessons')
    .insert(newLessons);

  if (error) {
    console.error('Weekplanning fout:', error);
    toast(`Fout bij klaarzetten: ${error.message}`);
    return;
  }

  toast(`${newLessons.length} trainingen succesvol toegevoegd`);

  document
    .querySelectorAll('.weekEnabled')
    .forEach(checkbox => {
      checkbox.checked = false;
    });

  await loadData();
  await renderAdmin();
  render();
}
async function editLesson(id) {
  if (!isAdmin) {
    toast('Geen beheerdersrechten');
    return;
  }

  const lesson = lessons.find(
    l => String(l.id) === String(id)
  );

  if (!lesson) {
    toast('Training niet gevonden');
    return;
  }

  const lessonStart = new Date(
    `${lesson.lesson_date}T${String(lesson.lesson_time).slice(0, 5)}:00`
  );

  if (lessonStart <= new Date()) {
    toast('Afgelopen trainingen kun je niet wijzigen');
    return;
  }

  const date = prompt('Datum (JJJJ-MM-DD):', lesson.lesson_date);
  if (date === null) return;

  const time = prompt(
    'Starttijd (UU:MM):',
    String(lesson.lesson_time).slice(0, 5)
  );
  if (time === null) return;

  const location = prompt('Locatie:', lesson.location);
  if (location === null) return;

  const maximum = prompt(
    'Maximumaantal deelnemers:',
    lesson.max_participants
  );
  if (maximum === null) return;

  const maxParticipants = Number(maximum);

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !/^\d{2}:\d{2}$/.test(time) ||
    !Number.isFinite(new Date(`${date}T${time}:00`).getTime()) ||
    new Date(`${date}T${time}:00`) <= new Date() ||
    !location.trim() ||
    !Number.isInteger(maxParticipants) ||
    maxParticipants < 1
  ) {
    toast('Controleer datum, tijd, locatie en maximum');
    return;
  }

  const { count, error: countError } = await supabaseClient
    .from('bookings')
    .select('user_id', { count: 'exact', head: true })
    .eq('lesson_id', id);

  if (countError) {
    toast('Aantal inschrijvingen controleren mislukt');
    return;
  }

  if (maxParticipants < (count || 0)) {
    toast('Maximum mag niet lager zijn dan het aantal inschrijvingen');
    return;
  }

  const confirmed = confirm(
    'Training wijzigen?\n\n' +
    `${date} om ${time}\n` +
    `${location.trim()}\n` +
    `Maximaal ${maxParticipants} deelnemers\n\n` +
    'Bestaande inschrijvingen blijven behouden.'
  );

  if (!confirmed) return;

  const { error } = await supabaseClient
    .from('lessons')
    .update({
      lesson_date: date,
      lesson_time: time,
      location: location.trim(),
      max_participants: maxParticipants
    })
    .eq('id', id);

  if (error) {
    console.error(error);
    toast('Training wijzigen mislukt: ' + error.message);
    return;
  }

  toast('Training gewijzigd');

  await loadData();
  await renderAdmin();
  render();
}
/* =========================
   BEHEER TONEN
========================= */

/*
 * Training annuleren vanuit beheer.
 *
 * - Geeft trainingstegoed terug aan aangemelde klanten
 * - Verwijdert de reservelijst
 * - Verwijdert de inschrijvingen
 * - Verwijdert daarna de training
 */
async function cancelLesson(id) {
  if (!isAdmin) {
    toast('Geen toegang');
    return;
  }

  const lesson = lessons.find(
    l => String(l.id) === String(id)
  );

  if (!lesson) {
    toast('Training niet gevonden');
    return;
  }

  const confirmed = confirm(
    `Weet je zeker dat je deze training wilt annuleren?\n\n` +
    `${fmtDate(lesson.lesson_date)} - ` +
    `${String(lesson.lesson_time).slice(0, 5)}\n\n` +
    `Aangemelde klanten krijgen hun trainingstegoed terug.`
  );

  if (!confirmed) {
    return;
  }

  try {

    /* =========================
       INSCHRIJVINGEN OPHALEN
    ========================= */

    const {
      data: lessonBookings,
      error: bookingsError
    } = await supabaseClient
      .from('bookings')
      .select('user_id')
      .eq('lesson_id', id);

    if (bookingsError) {
      console.error(bookingsError);
      toast('Inschrijvingen ophalen mislukt');
      return;
    }


    /* =========================
       TEGOED TERUGGEVEN
    ========================= */

    for (const booking of (lessonBookings || [])) {

      const {
        data: customer,
        error: customerError
      } = await supabaseClient
        .from('profiles')
       .select('rides')
        .eq('id', booking.user_id)
        .single();

      if (customerError) {
        console.error(customerError);
        toast(
          'Training niet geannuleerd: tegoed teruggeven mislukt'
        );
        return;
      }

    const currentRides =
  Number(customer?.rides || 0);

      const { error: creditError } =
        await supabaseClient
          .from('profiles')
     .update({
  rides: currentRides + 1
})
          .eq('id', booking.user_id);

      if (creditError) {
        console.error(creditError);
        toast(
          'Training niet geannuleerd: tegoed teruggeven mislukt'
        );
        return;
      }
    }


    /* =========================
       RESERVELIJST VERWIJDEREN
    ========================= */

    const { error: waitlistError } =
      await supabaseClient
        .from('waitlist')
        .delete()
        .eq('lesson_id', id);

    if (waitlistError) {
      console.error(waitlistError);
      toast('Reservelijst verwijderen mislukt');
      return;
    }


    /* =========================
       INSCHRIJVINGEN VERWIJDEREN
    ========================= */

    const { error: deleteBookingsError } =
      await supabaseClient
        .from('bookings')
        .delete()
        .eq('lesson_id', id);

    if (deleteBookingsError) {
      console.error(deleteBookingsError);
      toast('Inschrijvingen verwijderen mislukt');
      return;
    }


    /* =========================
       TRAINING VERWIJDEREN
    ========================= */

    const { error: lessonError } =
      await supabaseClient
        .from('lessons')
        .delete()
        .eq('id', id);

    if (lessonError) {
      console.error(lessonError);
      toast('Training verwijderen mislukt');
      return;
    }


    /* =========================
       KLAAR
    ========================= */

    toast('Training geannuleerd');

    await loadData();
    await renderAdmin();

    render();

  } catch (error) {
    console.error(error);
    toast('Annuleren van training mislukt');
  }
}


/* =========================
   BEHEER WEERGEVEN
========================= */


async function dscLoadLoyaltyRequests() {
  const box = $('#dscLoyaltyRequests');
  const owner = session?.user?.id;
  if (!box || !isAdmin || !owner) return;
  const generation = ++dscLoyaltyRequestGeneration;
  box.textContent = 'Aanvragen laden…';
  try {
    // De bestaande aanvraagregistratie; toon alleen relevante velden aan de beheerder.
    const { data, error } = await supabaseClient.from('ride_requests')
      .select('*').in('rides', [25, 50]).limit(200);
    if (!isAdmin || session?.user?.id !== owner || generation !== dscLoyaltyRequestGeneration) return;
    if (error) throw error;
    const rows = [...(data || [])].filter(r => dscLoyaltyPrice(r.rides) !== null).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    if (!rows.length) { box.textContent = 'Nog geen aanvragen voor 25 of 50 trainingen.'; return; }
    box.innerHTML = rows.map(r => {
      const member = dscLoyaltyMembers[String(r.user_id)];
      const date = r.created_at ? new Date(r.created_at) : null;
      const when = date && !Number.isNaN(date.getTime()) ? date.toLocaleString('nl-NL') : '';
      const details = [member?.email, when, r.status != null ? String(r.status) : null].filter(Boolean).map(esc).join(' · ');
      const name = member?.name || 'Onbekende deelnemer';
      const requestId = r.id == null ? '' : String(r.id);
      const busy = dscLoyaltyDeleting.has(`${owner}:${requestId}`);
      const removeButton = requestId ? `<button class="danger" type="button" data-dsc-loyalty-delete="${esc(requestId)}" data-request-name="${esc(name)}" data-request-rides="${Number(r.rides)}" aria-label="Verwijder aanvraag van ${esc(name)} voor ${Number(r.rides)} trainingen" ${busy ? 'disabled' : ''}>${busy ? 'Verwijderen…' : 'Verwijderen'}</button>` : '';
      return `<div class="lesson" style="margin-top:10px;"><div style="flex:1;min-width:0;overflow-wrap:anywhere;"><strong>${esc(name)}</strong><div class="meta">${Number(r.rides)} trainingen · € ${dscLoyaltyPrice(r.rides)}</div>${details ? `<div class="meta">${details}</div>` : ''}</div>${removeButton}</div>`;
    }).join('');
    if (rows.length === 200) box.insertAdjacentHTML('beforeend', '<p class="muted">Maximaal 200 aanvragen worden getoond.</p>');
  } catch (error) {
    if (session?.user?.id === owner && generation === dscLoyaltyRequestGeneration) {
      console.error('Loyaliteitsaanvragen ophalen:', error);
      box.textContent = 'Aanvragen konden niet worden geladen. Probeer opnieuw.';
    }
  }
}

// Alleen de aangewezen loyaliteitsaanvraag verwijderen; Supabase controleert
// de beheerdersrechten opnieuw. Geen wijziging aan tegoed of betaalgegevens.
async function dscDeleteLoyaltyRequest(button) {
  const owner = session?.user?.id;
  if (!isAdmin || !owner || !button || button.disabled) return;
  const generation = dscAuthGeneration;
  const requestId = button.dataset.dscLoyaltyDelete;
  const rides = Number(button.dataset.requestRides);
  if (!requestId || dscLoyaltyPrice(rides) === null) return;
  const key = `${owner}:${requestId}`;
  if (dscLoyaltyDeleting.has(key)) return;
  const name = button.dataset.requestName || 'deze deelnemer';
  if (!confirm(`Wil je de aanvraag van ${name} voor ${rides} trainingen (€ ${dscLoyaltyPrice(rides)}) definitief verwijderen?\n\nControleer eerst of de betaling is verwerkt. Alleen de aanvraag wordt verwijderd; een betaling of bestaand trainingstegoed wordt niet aangepast.`)) return;

  dscLoyaltyDeleting.add(key);
  button.disabled = true;
  button.textContent = 'Verwijderen…';
  const stillAdmin = () => isAdmin && session?.user?.id === owner && dscAuthGeneration === generation;
  let refresh = false;
  try {
    const { data, error } = await supabaseClient.rpc('dsc_admin_delete_loyalty_request', {
      p_request_id: requestId
    });
    if (!stillAdmin()) return;
    if (error) throw error;
    refresh = true;
    toast(data === true ? 'Aanvraag verwijderd' : 'Aanvraag is niet meer aanwezig.');
  } catch (error) {
    if (stillAdmin()) {
      console.error('Loyaliteitsaanvraag verwijderen:', error);
      toast('Aanvraag verwijderen kon niet worden bevestigd. Vernieuw het overzicht en probeer zo nodig opnieuw.');
    }
  } finally {
    dscLoyaltyDeleting.delete(key);
    if (stillAdmin()) {
      if (refresh) {
        await dscLoadLoyaltyRequests();
      } else {
        for (const current of $$('#dscLoyaltyRequests [data-dsc-loyalty-delete]')) {
          if (current.dataset.dscLoyaltyDelete === requestId) {
            current.disabled = false;
            current.textContent = 'Verwijderen';
          }
        }
      }
    }
  }
}

async function renderAdmin() {
  await dscNY27RenderAdmin();

  const trialBox = $('#trialLessons');

  if (trialBox) {
    if (trialLessons.length > 0) {
      trialBox.innerHTML = `
        <div style="margin-top:16px;">

          <strong>Geplande proeflessen</strong>

          ${trialLessons.map(trial => `
            <div class="lesson">

              <div>

                <strong>${esc(trial.name)}</strong>

                <div class="meta">
                  \u{1f4c5} ${esc(fmtDate(trial.trial_date))}
                  |
                  \u{23f0} ${esc(String(trial.trial_time || '').slice(0, 5))}
                </div>

              </div>

              <button
                class="danger"
                type="button"
                data-delete-trial="${trial.id}"
              >
                Verwijderen
              </button>

            </div>
          `).join('')}

        </div>
      `;
    } else {
      trialBox.innerHTML = `
        <p class="meta" style="margin-top:16px;">
          Geen proeflessen gepland.
        </p>
      `;
    }
  }

  const {
    data: members,
    error: memberError
  } = await supabaseClient
    .from('profiles')
    .select('id,name,email,rides,credit_expires_at')
    .order('name');

  if (memberError) {
    console.error(memberError);
  }

  const membersById = Object.fromEntries(
    (members || []).map(member => [
      String(member.id),
      member
    ])
  );
  if (isAdmin) {
    dscLoyaltyMembers = membersById;
    if ($('#dscLoyaltyRequestsFold')?.open) void dscLoadLoyaltyRequests();
  }

  const {
    data: bookings,
    error: bookingError
  } = await supabaseClient
    .from('bookings')
    .select('lesson_id,user_id');

  if (bookingError) {
    console.error(bookingError);
  }

  const adminCustomers = $('#adminCustomers');

  if (adminCustomers) {
    adminCustomers.innerHTML =
      members?.length
        ? `
         <div style="margin-bottom:12px;">
  <strong>Aantal klanten: ${members.length}</strong>
</div>

<table class="table">

            <thead>
              <tr>
                <th>Naam</th>
                <th>E-mail</th>
                <th>Training tegoed</th>
                <th>Geldig t/m</th>
                <th>Actie</th>
              </tr>
            </thead>

            <tbody>

              ${members.map(m => `
                <tr>

                  <td>
                    ${esc(m.name)}
                  </td>

                  <td>
                    ${esc(m.email)}
                  </td>

                  <td>
                    <strong>
                      ${Number(m.rides || 0)}
                    </strong>
                  </td>

                  <td>
                    ${
                      m.credit_expires_at &&
                      Number(m.rides || 0) > 0
                        ? new Date(
                            m.credit_expires_at
                          ).toLocaleDateString(
                            'nl-NL',
                            {
                              day: 'numeric',
                              month: 'long',
                              year: 'numeric'
                            }
                          )
                        : '-'
                    }
                  </td>

                  <td>

                    <button
                      class="secondary"
                      data-credit-minus="${m.id}"
                      type="button"
                    >
                      -1
                    </button>

                    <button
                      class="primary"
                      data-credit-plus="${m.id}"
                      type="button"
                    >
                      +1
                    </button>

                    <br>

                    <button
                      class="primary"
                      data-credit-add="${m.id}"
                      data-amount="1"
                      type="button"
                    >
                      1 losse les
                    </button>

                    <button
                      class="primary"
                      data-credit-add="${m.id}"
                      data-amount="5"
                      type="button"
                    >
                      5 lessen
                    </button>

                    <button
                      class="primary"
                      data-credit-add="${m.id}"
                      data-amount="12"
                      type="button"
                    >
                      12 lessen
                    </button>

                    <button
                      class="primary"
                      data-credit-add="${m.id}"
                      data-amount="25"
                      type="button"
                    >
                      25 lessen · 18 mnd · € 210
                    </button>
                    <button
                      class="primary"
                      data-credit-add="${m.id}"
                      data-amount="50"
                      type="button"
                    >
                      50 lessen · 18 mnd · € 400
                    </button>

                    <div style="margin:8px 0;">
                      <small style="display:block;color:#a34f16;font-weight:700;">🎁 Eindejaarsactie 16–31 dec 2026</small>
                      <button class="secondary" data-credit-add="${m.id}" data-amount="6" data-year-end-promo="true" type="button">5 + 1 cadeau</button>
                      <button class="secondary" data-credit-add="${m.id}" data-amount="13" data-year-end-promo="true" type="button">12 + 1 cadeau</button>
                    </div>

                    <button
                      class="danger"
                      data-delete-customer="${m.id}"
                      type="button"
                    >
                      Verwijderen
                    </button>

                  </td>

                </tr>
              `).join('')}

            </tbody>

          </table>
        `
        : '<p>Nog geen deelnemers.</p>';
  }

  const adminLessons = $('#adminLessons');

  if (adminLessons) {
    if (lessons.length) {
      const lessonItems = await Promise.all(
        lessons.map(async l => {
          const bs = (bookings || []).filter(
            b =>
              String(b.lesson_id) ===
              String(l.id)
          );

          const attendees = bs.map(booking => {
            const member =
              membersById[String(booking.user_id)];

          return member
  ? `${member.name || member.email} (${member.rides ?? 0} tegoed)`
  : 'Onbekende deelnemer';
          });

          const trialAttendees = (trialLessons || [])
            .filter(
              trial =>
                trial.trial_date === l.lesson_date &&
                String(trial.trial_time || '').slice(0, 5) ===
                  String(l.lesson_time || '').slice(0, 5)
            )
            .map(trial => trial.name);

          attendees.push(...trialAttendees);

          const {
            data: waitlistData,
            error: waitlistError
          } = await supabaseClient
            .from('waitlist')
            .select('id, user_id')
            .eq('lesson_id', l.id);

          if (waitlistError) {
            console.error(waitlistError);
          }

          const ws = waitlistData || [];
const waitlistNames = ws.map(waiting => {
  const member =
    membersById[String(waiting.user_id)];

  return member
    ? member.name || member.email
    : 'Onbekende deelnemer';
});
          const trialCount = trialAttendees.length;

          return `
            <div class="lesson" data-lesson-id="${esc(l.id)}">

              <div>

                <h3>
                  ${esc(fmtDate(l.lesson_date))}
                  -
                  ${esc(String(l.lesson_time).slice(0, 5))}
                </h3>

                <div class="meta">

                  Locatie ${esc(l.location)}

                  |

                  ${bs.length + trialCount}/${l.max_participants} deelnemers

                  | ${ws.length} reserve

                  ${
                    attendees.length
                      ? `
                        <div class="meta">
                          <strong>Aangemeld:</strong>
                          <br>
                          ${attendees
                            .map(name => `- ${esc(name)}`)
                            .join('<br>')}
                        </div>
                      `
                      : `
                        <div class="meta">
                          <strong>Aangemeld:</strong> niemand
                        </div>
                      `
                  }
                  ${
  waitlistNames.length
    ? `
      <div class="meta" style="margin-top:10px;">
        <strong>Reserve:</strong>
        <br>
        ${waitlistNames
          .map((name, index) => `${index + 1}. ${esc(name)}`)
          .join('<br>')}
      </div>
    `
    : `
      <div class="meta" style="margin-top:10px;">
        <strong>Reserve:</strong> niemand
      </div>
    `
}
${
  new Date(
    `${l.lesson_date}T${String(l.lesson_time).slice(0, 5)}:00`
  ) > new Date()
    ? `
      <div style="margin-top:12px;">
      <button
  type="button"
  class="secondary"
  onclick="editLesson('${l.id}')"
>
  ✏️ Training wijzigen
</button>
        <button
          type="button"
          class="danger"
          onclick="cancelLesson('${l.id}')"
        >
          Training annuleren
        </button>
      </div>
    `
    : ''
}

                </div>

              </div>

            </div>
          `;
        })
      );
const { data: afgeslotenTrainingen, error: afsluitFout } =
  await supabaseClient
    .from('dsc_closed_lessons')
    .select('lesson_id');

if (afsluitFout) {
  throw afsluitFout;
}

const afgeslotenIds = new Set(
  (afgeslotenTrainingen || []).map(x => String(x.lesson_id))
);

const isPast = lesson =>
  afgeslotenIds.has(String(lesson.id));

const upcomingItems = lessonItems.filter(
  (_, i) => !isPast(lessons[i])
);

const pastItems = lessonItems.filter(
  (_, i) => isPast(lessons[i])
);

adminLessons.innerHTML =
  upcomingItems.join('') ||
  '<p>Geen komende trainingen.</p>';

const adminPastLessons = $('#adminPastLessons');

if (adminPastLessons) {
  adminPastLessons.innerHTML =
    pastItems.reverse().join('') ||
    '<p>Geen trainingen geweest.</p>';
}

} else {
  adminLessons.innerHTML =
    '<p>Geen komende trainingen.</p>';

  const adminPastLessons = $('#adminPastLessons');

  if (adminPastLessons) {
    adminPastLessons.innerHTML =
      '<p>Geen trainingen geweest.</p>';
  }
}
  }
}


/* =========================
   KLANT ZOEKEN
========================= */

const customerSearch = $('#customerSearch');

if (customerSearch) {
  customerSearch.oninput = () => {
    const zoekterm =
      customerSearch.value.trim().toLowerCase();

    $$('#adminCustomers tbody tr').forEach(row => {
      const naam =
        row.children[0]?.textContent.toLowerCase() || '';

      const email =
        row.children[1]?.textContent.toLowerCase() || '';

      const achternaam =
        naam.trim().split(/\s+/).slice(-1)[0] || '';

      row.style.display =
        achternaam.includes(zoekterm) ||
        email.includes(zoekterm)
          ? ''
          : 'none';
    });
  };
}


/* =========================
   MEDEDELING
========================= */

async function saveAnnouncement() {
  if (!isAdmin) {
    toast('Geen toegang');
    return;
  }

  const title =
    $('#adminAnnouncementTitle')?.value.trim();

  const message =
    $('#adminAnnouncementMessage')?.value.trim();

  const startsAt =
    $('#adminAnnouncementStarts')?.value ||
    new Date().toISOString().slice(0, 10);

  const endsAt =
    $('#adminAnnouncementEnds')?.value ||
    null;

  const active =
    !!$('#adminAnnouncementActive')?.checked;

  if (!title || !message) {
    toast('Vul titel en bericht in');
    return;
  }

  const {
    error: deactivateError
  } = await supabaseClient
    .from('announcements')
    .update({
      active: false
    })
    .eq('active', true);

  if (deactivateError) {
    console.error(deactivateError);
    toast(deactivateError.message);
    return;
  }

  const { error } = await supabaseClient
    .from('announcements')
    .insert({
      title,
      message,
      starts_at: startsAt,
      ends_at: endsAt,
      active
    });

  if (error) {
    console.error(error);
    toast(error.message);
    return;
  }

  toast('Mededeling opgeslagen');

  await loadData();

  render();
}


async function deleteAnnouncement() {
  if (!isAdmin) {
    toast('Geen toegang');
    return;
  }

  const confirmed = confirm(
    'Weet je zeker dat je de mededeling wilt verwijderen?'
  );

  if (!confirmed) return;

  const { error } = await supabaseClient
    .from('announcements')
    .update({
      active: false
    })
    .eq('active', true);

  if (error) {
    console.error(error);
    toast('Mededeling verwijderen mislukt');
    return;
  }

  if ($('#adminAnnouncementTitle')) {
    $('#adminAnnouncementTitle').value = '';
  }

  if ($('#adminAnnouncementMessage')) {
    $('#adminAnnouncementMessage').value = '';
  }

  if ($('#adminAnnouncementStarts')) {
    $('#adminAnnouncementStarts').value = '';
  }

  if ($('#adminAnnouncementEnds')) {
    $('#adminAnnouncementEnds').value = '';
  }

  if ($('#adminAnnouncementActive')) {
    $('#adminAnnouncementActive').checked = false;
  }

  toast('Mededeling verwijderd');

  await loadData();

  render();
}


/* =========================
   TRAINING TEGOED
========================= */

// Kalendermaanden afronden op de laatste geldige dag van de doelmaand.
// Een eerder toegekende langere geldigheidsduur mag nooit worden verkort.
function dscCreditExpiry(amount, existing, now = new Date()) {
  const expiry = new Date(now.getTime());
  const day = expiry.getDate();
  expiry.setDate(1);
  expiry.setMonth(expiry.getMonth() + (dscLoyaltyPrice(amount) !== null ? 18 : 12));
  const lastDay = new Date(expiry.getFullYear(), expiry.getMonth() + 1, 0).getDate();
  expiry.setDate(Math.min(day, lastDay));
  const previous = existing ? new Date(existing) : null;
  return (previous && previous > expiry ? previous : expiry).toISOString();
}

async function changeCredit(userId, amount) {
  if (!isAdmin || !session?.user?.id) { toast('Geen beheerdersrechten'); return; }
  const {
    data: customerProfile,
    error
  } = await supabaseClient
    .from('profiles')
    .select('rides,credit_expires_at')
    .eq('id', userId)
    .single();

  if (error) {
    console.error(error);
    toast('Training tegoed aanpassen mislukt');
    return;
  }

  const newRides = Math.max(
    0,
    Number(customerProfile.rides || 0) + amount
  );

  const updateData = {
    rides: newRides
  };

  if (amount > 0) {
    updateData.credit_expires_at = dscCreditExpiry(amount, customerProfile.credit_expires_at);
  }

  // Alleen bijwerken als saldo én vervaldatum sinds het lezen niet zijn gewijzigd.
  // Zo kan een gelijktijdige boeking niet verloren gaan door een beheeractie.
  let update = supabaseClient
    .from('profiles')
    .update(updateData)
    .eq('id', userId)
    .eq('rides', customerProfile.rides);
  update = customerProfile.credit_expires_at == null
    ? update.is('credit_expires_at', null)
    : update.eq('credit_expires_at', customerProfile.credit_expires_at);
  const { data: updated, error: updateError } = await update.select('id').maybeSingle();

  if (updateError || !updated) {
    if (updateError) console.error(updateError);
    toast(updateError ? 'Training tegoed aanpassen mislukt' : 'Het tegoed is ondertussen gewijzigd. Controleer het saldo en probeer opnieuw.');
    return;
  }

  toast('Training tegoed aangepast');

  if (
    session?.user?.id === userId
  ) {
    await loadProfile();
    render();
  }

  await renderAdmin();
}


/* =========================
   KLANT VERWIJDEREN
========================= */

document.addEventListener(
  'click',
  async e => {
    const btn = e.target.closest(
      '[data-delete-customer]'
    );

    if (!btn) return;

    const customerId =
      btn.dataset.deleteCustomer;

    if (!isAdmin) {
      toast(
        'Alleen de beheerder kan klanten verwijderen'
      );
      return;
    }

    if (
      customerId ===
      session?.user?.id
    ) {
      toast(
        'Je kunt je eigen beheerdersaccount niet verwijderen'
      );
      return;
    }

    const zeker = window.confirm(
      'Weet je zeker dat je deze klant volledig wilt verwijderen?\n\n' +
      'Het account, trainingstegoed, inschrijvingen en reserveplekken worden definitief verwijderd.'
    );

    if (!zeker) return;

    const oudeTekst = btn.textContent;

    btn.disabled = true;
    btn.textContent = 'Verwijderen...';

    const { error } = await supabaseClient.rpc(
      'admin_delete_customer',
      {
        p_user_id: customerId
      }
    );

    if (error) {
      console.error(
        'Klant verwijderen mislukt:',
        error
      );

      toast(
        'Verwijderen mislukt: ' +
        error.message
      );

      btn.disabled = false;
      btn.textContent = oudeTekst;

      return;
    }

    const rij = btn.closest('tr');

    if (rij) {
      rij.remove();
    }

    toast('Klant volledig verwijderd');
  }
);


/* =========================
   KNOPPEN
========================= */

const signUpBtn = $('#signUpBtn');
const nameInput = $('#nameInput');
const emailInput = $('#emailInput');
const signUpPasswordInput = $('#passwordInput');

function updateSignUpButton() {
  if (!signUpBtn) return;

  const complete =
    nameInput?.value.trim().length > 0 &&
    emailInput?.value.trim().length > 0 &&
    signUpPasswordInput?.value.length >= 6;

  if (complete) {
    signUpBtn.classList.remove('secondary');
    signUpBtn.classList.remove('primary');
    signUpBtn.style.background = '#28a745';
    signUpBtn.style.color = '#ffffff';
  } else {
    signUpBtn.classList.remove('primary');
    signUpBtn.classList.add('secondary');
    signUpBtn.style.background = '';
    signUpBtn.style.color = '';
  }
}

if (signUpBtn) {
  signUpBtn.onclick = signUp;

  [nameInput, emailInput, signUpPasswordInput].forEach(input => {
    if (input) {
      input.addEventListener('input', updateSignUpButton);
    }
  });

  updateSignUpButton();
}

const loginBtn = $('#loginBtn');

if (loginBtn) {
  loginBtn.onclick = signIn;
}

const togglePasswordBtn = $('#togglePassword');
const passwordInput = $('#passwordInput');

if (togglePasswordBtn && passwordInput) {
  togglePasswordBtn.onclick = () => {
    const isHidden = passwordInput.type === 'password';

    passwordInput.type = isHidden ? 'text' : 'password';

    // Verborgen = aapje, zichtbaar = oogje
    togglePasswordBtn.textContent = isHidden ? '\u{1f441}\u{fe0f}' : '\u{1f648}';
    togglePasswordBtn.setAttribute(
      'aria-label',
      isHidden ? 'Wachtwoord verbergen' : 'Wachtwoord tonen'
    );
  };
}

const forgotPasswordBtn = $('#forgotPasswordBtn');

if (forgotPasswordBtn) {
  forgotPasswordBtn.onclick = forgotPassword;
}

const accountHelpBtn = $('#accountHelpBtn');
const accountHelp = $('#accountHelp');

if (accountHelpBtn && accountHelp) {
  accountHelpBtn.onclick = () => {
    accountHelp.classList.toggle('hidden');

    accountHelpBtn.textContent =
      accountHelp.classList.contains('hidden')
        ? '\u{1f4d6} Bekijk uitleg account aanmaken'
        : '\u{1f4d6} Verberg uitleg account aanmaken';
  };
}

const saveNewPasswordBtn = $('#saveNewPasswordBtn');

if (saveNewPasswordBtn) {
  saveNewPasswordBtn.onclick = saveNewPassword;
}

const logoutBtn = $('#logoutBtn');

if (logoutBtn) {
  logoutBtn.onclick = signOut;
}

const adminTabBtn = $('#adminTabBtn');

if (adminTabBtn) {
  adminTabBtn.onclick = showAdmin;
}

const adminLogout = $('#adminLogout');

if (adminLogout) {
  adminLogout.onclick = showApp;
}

const saveAnnouncementBtn = $('#saveAnnouncementBtn');

if (saveAnnouncementBtn) {
  saveAnnouncementBtn.onclick = saveAnnouncement;
}

const deleteAnnouncementBtn = $('#deleteAnnouncementBtn');

if (deleteAnnouncementBtn) {
  deleteAnnouncementBtn.onclick = deleteAnnouncement;
}

const addLessonBtn = $('#addLesson');

if (addLessonBtn) {
  addLessonBtn.onclick = addLesson;
}

const addWeekLessonsBtn = $('#addWeekLessons');

if (addWeekLessonsBtn) {
  addWeekLessonsBtn.onclick = addWeekLessons;
}

const addTrialLessonBtn = $('#addTrialLesson');

if (addTrialLessonBtn) {
  addTrialLessonBtn.onclick = addTrialLesson;
}


const trialLessonsBox = $('#trialLessons');

if (trialLessonsBox) {
  trialLessonsBox.onclick = async e => {
    const deleteBtn = e.target.closest(
      '[data-delete-trial]'
    );

    if (!deleteBtn) return;

    await deleteTrialLesson(
      deleteBtn.dataset.deleteTrial
    );
  };
}


const dscLoyaltyFold = $('#dscLoyaltyRequestsFold');
if (dscLoyaltyFold) dscLoyaltyFold.addEventListener('toggle', () => {
  if (dscLoyaltyFold.open) void dscLoadLoyaltyRequests();
});
$('#dscLoyaltyRefresh')?.addEventListener('click', dscLoadLoyaltyRequests);
$('#dscLoyaltyRequests')?.addEventListener('click', e => {
  const button = e.target.closest('[data-dsc-loyalty-delete]');
  if (button) void dscDeleteLoyaltyRequest(button);
});

const adminCustomersBox = $('#adminCustomers');

if (adminCustomersBox) {
  adminCustomersBox.onclick = async e => {
    const minusBtn = e.target.closest(
      '[data-credit-minus]'
    );

    const plusBtn = e.target.closest(
      '[data-credit-plus]'
    );

    const addBtn = e.target.closest(
      '[data-credit-add]'
    );

    if (minusBtn) {
      await changeCredit(
        minusBtn.dataset.creditMinus,
        -1
      );
      return;
    }

    if (addBtn) {
      const amount = Number(
        addBtn.dataset.amount || 0
      );

      if (amount > 0) {
        const promo = addBtn.dataset.yearEndPromo === 'true';
        if (promo && !confirm(`Is de betaling voor deze actie ontvangen (16 t/m 31 december 2026) en is het tegoed nog niet bijgeschreven? Voeg ${amount} trainingen toe?`)) return;
        if (dscLoyaltyPrice(amount) !== null && !confirm(`Is de betaling van € ${dscLoyaltyPrice(amount)} ontvangen en is dit loyaliteitstegoed nog niet bijgeschreven? Voeg ${amount} trainingen toe en verleng het volledige tegoed tot minimaal 18 maanden.`)) return;
        if (addBtn.disabled) return;
        addBtn.disabled = true;
        try {
          await changeCredit(addBtn.dataset.creditAdd, amount);
        } finally {
          addBtn.disabled = false;
        }
      }

      return;
    }

    if (plusBtn) {
      await changeCredit(
        plusBtn.dataset.creditPlus,
        1
      );
    }
  };
}


/* =========================
   TABBLADEN
========================= */

$$('.tab[data-tab]').forEach(btn => {
  btn.onclick = () => {
    $$('.tab').forEach(b => {
      b.classList.remove('active');
    });

    btn.classList.add('active');

    $$('.panel').forEach(p => {
      p.classList.add('hidden');
    });

    if (btn.dataset.tab === 'rittenkaart') dscRenderYearEndPromo();
    if (['lessen','mijn'].includes(btn.dataset.tab)) dscNY27LoadAndRender();

    const panel = $('#' + btn.dataset.tab);

    if (panel) {
      panel.classList.remove('hidden');
    }
  };
});


/* =========================
   RITTENKAART KNOPPEN
========================= */

dscRenderYearEndPromo();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') dscRenderYearEndPromo();
});
// Ook wanneer de app open blijft rond middernacht.
setInterval(dscRenderYearEndPromo, 30000);

$$('.buy').forEach(btn => {
  btn.onclick = async () => {
    if (btn.disabled) return;
    dscRenderYearEndPromo();
    const rides = Number(btn.dataset.rides);
    btn.disabled = true;
    try {
      const saved = await requestRideCard(rides);
      if (!saved) return;

      if (rides === 5) {
        window.location.href =
          'https://betaalverzoek.rabobank.nl/betaalverzoek/?id=TJssJBxBTbGjXTnYr7Tvnw';
      }

      if (rides === 12) {
        window.location.href =
          'https://betaalverzoek.rabobank.nl/betaalverzoek/?id=9EANg5D3QCCgbQpY73u2Tw';
      }

      if (rides === 25) {
        window.location.href =
          'https://betaalverzoek.rabobank.nl/betaalverzoek/?id=hoPgKvyfRKCmQUCjshM4oA';
      }

      if (rides === 50) {
        window.location.href =
          'https://betaalverzoek.rabobank.nl/betaalverzoek/?id=tkHmd3bnQfm3QFnLQPW-tA';
      }
    } catch (error) {
      console.error(error);
      toast('Aanvraag kon niet worden bevestigd. Controleer je verbinding voordat je opnieuw aanvraagt.');
    } finally {
      btn.disabled = false;
    }
  };
});


/* =========================
   SUPABASE LOGIN STATUS
========================= */

supabaseClient.auth.onAuthStateChange((event, newSession) => {
  session = newSession;

  if (event === 'PASSWORD_RECOVERY') {
    isPasswordRecovery = true;
    showPasswordRecovery();
    return;
  }

  if (isPasswordRecovery) {
    showPasswordRecovery();
    return;
  }

  if (!newSession) {
    dscAuthGeneration++;
    dscClearUserData();
    showLogin();
    return;
  }

  // Handmatige login initialiseert zelf. Auth-callbacks nooit dubbel bijladen.
  // Geen asynchrone Supabase-aanroep binnen de auth-callback.
  if (dscSignInBusy) return;
  if (profile?.id === newSession.user.id && $('#loginView')?.classList.contains('hidden')) return;
  setTimeout(() => {
    if (session?.user?.id !== newSession.user.id || isPasswordRecovery) return;
    refreshSession(newSession).catch(error => {
      console.error('Sessie vernieuwen mislukt:', error);
      dscAuthMessage('App laden mislukt. Probeer opnieuw.', true, true);
      toast('App laden mislukt. Probeer opnieuw.');
    });
  }, 0);
});

/* =========================
   PUSH / SERVICE WORKER
========================= */

function urlBase64ToUint8Array(base64String) {
  const padding =
    '='.repeat(
      (4 - (base64String.length % 4)) % 4
    );

  const base64 =
    (base64String + padding)
      .replace(/-/g, '+')
      .replace(/_/g, '/');

  const rawData = atob(base64);

  return Uint8Array.from(
    [...rawData].map(
      char => char.charCodeAt(0)
    )
  );
}


let dscRegistrationTask = null;
let dscSWReloadBound = false;
async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  if (dscRegistrationTask) return dscRegistrationTask;

  if (!dscSWReloadBound) {
    dscSWReloadBound = true;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // Een nieuwe worker mag nooit een actieve login, wachtwoordreset,
      // traininginschrijving of beheeractie onderbreken. De volgende start
      // gebruikt gewoon de nieuwe versie.
      if (reloading || isPasswordRecovery || dscSignInBusy || session?.user) return;
      reloading = true;
      window.location.reload();
    });
  }

  dscRegistrationTask = (async () => {
    try {
      const registration = await navigator.serviceWorker.register('./sw.js', {
        updateViaCache: 'none'
      });
      const update = () => registration.update().catch(error =>
        console.error('Service worker update mislukt:', error));
      // Beschikbare updates ophalen zonder de inlogprocedure te vertragen.
      update();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') update();
      });
      return registration;
    } catch (error) {
      console.error('Service worker registreren mislukt:', error);
      dscRegistrationTask = null;
      return null;
    }
  })();
  return dscRegistrationTask;
}


/* =========================
   PUSHMELDINGEN
========================= */

async function enableNotifications() {
  if (!session?.user) {
    toast(
      'Log eerst in om meldingen aan te zetten'
    );
    return;
  }

  if (
    !('Notification' in window) ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    toast(
      'Pushmeldingen worden op dit apparaat niet ondersteund'
    );
    return;
  }

  try {
    const permission =
      await Notification.requestPermission();

    if (permission !== 'granted') {
      toast(
        'Meldingen zijn niet toegestaan'
      );
      return;
    }

    let registration =
      await navigator.serviceWorker.getRegistration();

    if (!registration) {
      registration =
        await registerServiceWorker();
    }

    if (!registration) {
      throw new Error(
        'Service worker kon niet worden gestart'
      );
    }

    await navigator.serviceWorker.ready;

    let subscription =
      await registration.pushManager.getSubscription();

    if (subscription) {
      await subscription.unsubscribe();
    }

    subscription =
      await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey:
          urlBase64ToUint8Array(
            VAPID_PUBLIC_KEY
          )
      });

    const subscriptionData =
      subscription.toJSON();

    if (
      !subscription.endpoint ||
      !subscriptionData.keys?.p256dh ||
      !subscriptionData.keys?.auth
    ) {
      throw new Error(
        'Push-abonnement is niet compleet'
      );
    }

    const { error } =
      await supabaseClient
        .from('push_subscriptions')
        .upsert(
          {
            user_id:
              session.user.id,

            endpoint:
              subscription.endpoint,

            p256dh:
              subscriptionData.keys.p256dh,

            auth:
              subscriptionData.keys.auth
          },
          {
            onConflict: 'endpoint'
          }
        );

    if (error) {
      throw error;
    }

    toast('Meldingen staan aan \u{2705}');

  } catch (error) {
    console.error(
      'Meldingen aanzetten mislukt:',
      error
    );

    toast(
      `Mislukt: ${
        error?.message ||
        'onbekende fout'
      }`
    );
  }
}


const enableNotificationsBtn =
  $('#enableNotificationsBtn');

if (enableNotificationsBtn) {
  enableNotificationsBtn.onclick =
    enableNotifications;
}


/* =========================
   START APP
========================= */

async function startApp() {
  registerServiceWorker().catch(error => console.error('Service worker:', error));
  const slow = setTimeout(() => {
    if (!dscSignInBusy && !isPasswordRecovery && !profile && session?.user) {
      dscAuthMessage('De app wordt nog geladen. Je kunt opnieuw laden als dit blijft duren.', true, true);
    }
  }, 35000);
  try {
    await refreshSession();
  } catch (error) {
    console.error('App starten:', error);
    if (!isPasswordRecovery) dscAuthMessage('App laden mislukt. Probeer opnieuw.', true, true);
  } finally {
    clearTimeout(slow);
  }
}

/* ========================================================
   DIEGOSPORTCOACH - AANWEZIGHEID IN BEHEER

   Plak dit ONDERAAN het bestaande app.js bestand.

   Bestaande inschrijvingen en trainingstegoeden
   blijven intact.

   Trainingen vanaf 5 oktober 2026.
======================================================== */

const dscAttendanceStartDate = '2026-10-05';
const dscAttendanceDrafts = new Map();
const dscOriginalRenderAdmin = renderAdmin;


// Voeg bij afgelopen trainingen een aanwezigheidsknop toe.

renderAdmin = async function (...args) {
  await dscOriginalRenderAdmin.apply(this, args);

  if (!isAdmin || !session?.user) return;

  const cards = [
...document.querySelectorAll('#adminLessons > .lesson, #adminPastLessons > .lesson')
  ];

  if (!cards.length) return;

  let closedIds = new Set();

  const {
    data: closedLessons,
    error: closedError
  } = await supabaseClient
    .from('dsc_closed_lessons')
    .select('lesson_id')
    .gte('lesson_date', dscAttendanceStartDate);

  if (closedError) {
    console.error(
      'Aanwezigheidsstatus ophalen:',
      closedError
    );
  } else {
    closedIds = new Set(
      (closedLessons || []).map(
        x => String(x.lesson_id)
      )
    );
  }

  cards.forEach((card, index) => {
   const lesson = lessons.find(l => String(l.id) === String(card.dataset.lessonId));

    if (
      !lesson ||
      lesson.lesson_date < dscAttendanceStartDate
    ) {
      return;
    }

    const start = new Date(
      `${lesson.lesson_date}T${String(
        lesson.lesson_time
      ).slice(0, 5)}:00`
    );

    if (start > new Date()) return;

    const area = document.createElement('div');
    area.style.marginTop = '12px';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';

    button.dataset.dscAttendanceOpen =
      String(lesson.id);

    button.textContent =
      closedIds.has(String(lesson.id))
        ? '📋 Aanwezigheid corrigeren'
        : '📋 Training afsluiten / aanwezigheid';

    const panel = document.createElement('div');

    panel.className = 'hidden';

    panel.dataset.dscAttendancePanel =
      String(lesson.id);

    panel.style.marginTop = '12px';

    area.append(button, panel);
    card.appendChild(area);
  });
};


// Haal alle ingeschreven deelnemers op.

async function dscGetAttendanceParticipants(lesson) {
  const {
    data: bookings,
    error: bookingsError
  } = await supabaseClient
    .from('bookings')
    .select('user_id')
    .eq('lesson_id', lesson.id);

  if (bookingsError) throw bookingsError;

  const ids = [
    ...new Set(
      (bookings || [])
        .map(b => b.user_id)
        .filter(Boolean)
    )
  ];

  let members = [];

  if (ids.length) {
    const { data, error } = await supabaseClient
      .from('profiles')
      .select('id,name,email')
      .in('id', ids);

    if (error) throw error;

    members = data || [];
  }

  const membersById = new Map(
    members.map(m => [
      String(m.id),
      m
    ])
  );

  const participants = ids.map(id => {
    const member = membersById.get(String(id));

    return {
      id: null,
      key: `user:${id}`,
      userId: id,
      name:
        member?.name ||
        member?.email ||
        'Onbekende deelnemer',
      present: true
    };
  });


  // Ook proeflesdeelnemers meenemen.

  const {
    data: trials,
    error: trialError
  } = await supabaseClient
    .from('trial_lessons')
    .select('id,name,trial_time')
    .eq('trial_date', lesson.lesson_date);

  if (trialError) throw trialError;

  for (const trial of trials || []) {
    if (
      String(trial.trial_time || '').slice(0, 5) !==
      String(lesson.lesson_time || '').slice(0, 5)
    ) {
      continue;
    }

    participants.push({
      id: null,
      key: `trial:${trial.id}`,
      userId: null,
      name: trial.name || 'Proeflesdeelnemer',
      present: true
    });
  }

  return participants.sort(
    (a, b) => a.name.localeCompare(b.name, 'nl')
  );
}


// Open de aanwezigheidslijst.

async function dscOpenAttendance(lessonId, panel) {
  const lesson = lessons.find(
    l => String(l.id) === String(lessonId)
  );

  if (!lesson) {
    throw new Error('Training niet gevonden.');
  }

  const {
    data: closedRows,
    error: closedError
  } = await supabaseClient
    .from('dsc_closed_lessons')
    .select('id')
    .eq('lesson_id', String(lessonId))
    .limit(1);

  if (closedError) throw closedError;

  const closedId = closedRows?.[0]?.id || null;

  let participants;

  if (closedId) {
    const { data, error } = await supabaseClient
      .from('dsc_attendance_entries')
      .select(
        'id,participant_key,participant_user_id,participant_name,present'
      )
      .eq('closed_lesson_id', closedId)
      .order('participant_name');

    if (error) throw error;

    participants = (data || []).map(row => ({
      id: row.id,
      key: row.participant_key,
      userId: row.participant_user_id,
      name: row.participant_name,
      present: row.present === true
    }));

  } else {
    participants =
      await dscGetAttendanceParticipants(lesson);
  }

  dscAttendanceDrafts.set(String(lessonId), {
    closedId,
    participants
  });

  panel.innerHTML = '';

  const heading = document.createElement('p');

  heading.textContent = closedId
    ? 'Pas de aanwezigheid aan. Vink afwezige deelnemers uit.'
    : 'Iedereen staat standaard op aanwezig. Vink afwezige deelnemers uit en sla de training op.';

  panel.appendChild(heading);


  // Maak een vinkje per deelnemer.

  for (const participant of participants) {
    const label = document.createElement('label');

    label.style.display = 'block';
    label.style.padding = '7px 0';

    const checkbox = document.createElement('input');

    checkbox.type = 'checkbox';
    checkbox.checked = participant.present;

    checkbox.dataset.dscAttendanceKey =
      participant.key;

    label.append(
      checkbox,
      document.createTextNode(
        ` ${participant.name}`
      )
    );

    panel.appendChild(label);
  }

  if (!participants.length) {
    const empty = document.createElement('p');

    empty.textContent =
      'Geen ingeschreven deelnemers gevonden. Controleer dit voordat je afsluit.';

    panel.appendChild(empty);
  }


  // Opslaan-knop.

  const save = document.createElement('button');

  save.type = 'button';
  save.className = 'primary';

  save.dataset.dscAttendanceSave =
    String(lessonId);

  save.textContent = closedId
    ? 'Wijzigingen opslaan'
    : 'Training afsluiten en opslaan';

  panel.appendChild(save);
}


// Sla aanwezigheid op in Supabase.

async function dscSaveAttendance(lessonId, panel) {
  if (!isAdmin || !session?.user) {
    throw new Error('Geen beheerdersrechten.');
  }

  const draft = dscAttendanceDrafts.get(
    String(lessonId)
  );

  const lesson = lessons.find(
    l => String(l.id) === String(lessonId)
  );

  if (!draft || !lesson) {
    throw new Error(
      'Open de aanwezigheidslijst opnieuw.'
    );
  }

  const checks = new Map(
    [
      ...panel.querySelectorAll(
        '[data-dsc-attendance-key]'
      )
    ].map(c => [
      c.dataset.dscAttendanceKey,
      c.checked
    ])
  );

  const participants = draft.participants.map(p => ({
    ...p,
    present: checks.get(p.key) === true
  }));


  // Bestaande aanwezigheid corrigeren.

  if (draft.closedId) {
    for (const participant of participants) {
      const { error } = await supabaseClient
        .from('dsc_attendance_entries')
        .update({
          present: participant.present
        })
        .eq('id', participant.id)
        .eq(
          'closed_lesson_id',
          draft.closedId
        );

      if (error) throw error;
    }

    toast('Aanwezigheid bijgewerkt');
    return;
  }


  // Voorkom dat een training dubbel wordt afgesloten.

  const {
    data: existing,
    error: checkError
  } = await supabaseClient
    .from('dsc_closed_lessons')
    .select('id')
    .eq('lesson_id', String(lessonId))
    .limit(1);

  if (checkError) throw checkError;

  if (existing?.length) {
    throw new Error(
      'Deze training is al afgesloten. Open de lijst opnieuw om te corrigeren.'
    );
  }


  // Sla de afgesloten training op.

  const closedId = crypto.randomUUID();

  const { error: insertError } =
    await supabaseClient
      .from('dsc_closed_lessons')
      .insert({
        id: closedId,
        lesson_id: String(lessonId),
        lesson_label:
          `${fmtDate(lesson.lesson_date)} ` +
          `${String(lesson.lesson_time).slice(0, 5)} - ` +
          `${lesson.location || ''}`,
        lesson_date: lesson.lesson_date,
        closed_by: session.user.id,
        closed_at: new Date().toISOString()
      });

  if (insertError) throw insertError;


  // Sla alle deelnemers met hun aanwezigheid op.

  const rows = participants.map(p => ({
    id: crypto.randomUUID(),
    closed_lesson_id: closedId,
    participant_key: p.key,
    participant_user_id: p.userId,
    participant_name: p.name,
    present: p.present
  }));

  if (rows.length) {
    const { error: entryError } =
      await supabaseClient
        .from('dsc_attendance_entries')
        .insert(rows);

    if (entryError) {
      const { error: rollbackError } =
        await supabaseClient
          .from('dsc_closed_lessons')
          .delete()
          .eq('id', closedId);

      if (rollbackError) {
        console.error(
          'Terugdraaien mislukt:',
          rollbackError
        );

        throw new Error(
          'Opslaan mislukt. Controleer de database voordat je opnieuw probeert.'
        );
      }

      throw entryError;
    }
  }

  toast(
    'Training afgesloten: aanwezigheid opgeslagen'
  );
}


// Knoppen laten werken.

document.addEventListener('click', async event => {
  const open = event.target.closest(
    '[data-dsc-attendance-open]'
  );

  if (open) {
    if (!isAdmin) return;

    const id = open.dataset.dscAttendanceOpen;

    const panel = [
      ...document.querySelectorAll(
        '[data-dsc-attendance-panel]'
      )
    ].find(
      p => p.dataset.dscAttendancePanel === id
    );

    if (!panel) return;

    if (!panel.classList.contains('hidden')) {
      panel.classList.add('hidden');
      return;
    }

    open.disabled = true;
    panel.classList.remove('hidden');

    panel.textContent =
      'Aanwezigheid laden...';

    try {
      await dscOpenAttendance(id, panel);

    } catch (error) {
      console.error(
        'Aanwezigheid laden:',
        error
      );

      panel.textContent =
        `Ophalen mislukt: ${error.message}`;

    } finally {
      open.disabled = false;
    }

    return;
  }


  // Aanwezigheid opslaan.

  const save = event.target.closest(
    '[data-dsc-attendance-save]'
  );

  if (!save) return;

  const id = save.dataset.dscAttendanceSave;

  const panel = save.closest(
    '[data-dsc-attendance-panel]'
  );

  if (!panel) return;

  save.disabled = true;

  try {
    await dscSaveAttendance(id, panel);
    await renderAdmin();

  } catch (error) {
    console.error(
      'Aanwezigheid opslaan:',
      error
    );

    toast(
      `Opslaan mislukt: ${error.message}`
    );

    save.disabled = false;
  }
});


/* DiegoSportCoach - Weekoverzicht en totaaloverzicht (alleen Beheer)
   Voeg dit blok helemaal onderaan app.js toe, NA de aanwezigheidsmodule.
   Dit onderdeel leest alleen uit Supabase; het wijzigt geen inschrijvingen of tegoeden.
*/
(() => {
  const START_DATUM = '2026-10-05';
  const PER_PAGINA = 1000;
  let gegevens = null;
  let bezig = false;

  const veilig = (waarde) => String(waarde ?? '').replace(/[&<>"']/g, (teken) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[teken]));
  const normaal = (waarde) => String(waarde ?? '').trim().replace(/\s+/g, ' ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('nl-NL');
  const datumString = (datum) => `${datum.getFullYear()}-${String(datum.getMonth() + 1).padStart(2, '0')}-${String(datum.getDate()).padStart(2, '0')}`;
  const datumObject = (tekst) => new Date(`${tekst}T12:00:00`);
  const weekMaandag = (tekst) => {
    const d = datumObject(tekst);
    d.setDate(d.getDate() - (d.getDay() + 6) % 7);
    return datumString(d);
  };
  const plusDagen = (tekst, aantal) => {
    const d = datumObject(tekst);
    d.setDate(d.getDate() + aantal);
    return datumString(d);
  };
  const nlDatum = (tekst) => datumObject(tekst).toLocaleDateString('nl-NL');

  async function leesAlles(tabel, velden, sorteerKolom) {
    const alleRijen = [];
    for (let begin = 0; ; begin += PER_PAGINA) {
      const { data, error } = await supabaseClient.from(tabel)
        .select(velden)
        .order(sorteerKolom, { ascending: true })
        .range(begin, begin + PER_PAGINA - 1);
      if (error) throw new Error(`${tabel}: ${error.message}`);
      alleRijen.push(...(data || []));
      if (!data || data.length < PER_PAGINA) break;
    }
    return alleRijen;
  }

  async function haalGegevensOp() {
    const [lessen, aanwezigheid, historie, profielen] = await Promise.all([
      leesAlles('dsc_closed_lessons', 'id,lesson_date,lesson_label', 'id'),
      leesAlles('dsc_attendance_entries', 'id,closed_lesson_id,participant_key,participant_user_id,participant_name,present', 'id'),
      leesAlles('dsc_historical_attendance', 'source_row,first_name,last_name,historic_total,linked_user_id', 'source_row'),
      leesAlles('profiles', 'id,name', 'id')
    ]);

    const profielenPerId = new Map(profielen.map(p => [String(p.id), p]));
    const profielIdsPerNaam = new Map();
    for (const p of profielen) {
      const n = normaal(p.name);
      if (!profielIdsPerNaam.has(n)) profielIdsPerNaam.set(n, []);
      profielIdsPerNaam.get(n).push(String(p.id));
    }
    const deelnemers = new Map();
    function bepaalSleutel(id, naam) {
      if (id) return `u:${id}`;
      const matches = profielIdsPerNaam.get(normaal(naam)) || [];
      if (matches.length === 1) return `u:${matches[0]}`;
      return `n:${normaal(naam)}`;
    }
    function deelnemer(sleutel, naam) {
      if (!deelnemers.has(sleutel)) {
        const id = sleutel.startsWith('u:') ? sleutel.slice(2) : null;
        deelnemers.set(sleutel, {
          naam: profielenPerId.get(id)?.name || naam || 'Onbekend',
          historisch: 0,
          datums: [],
          nietGekoppeld: false
        });
      }
      return deelnemers.get(sleutel);
    }
    for (const p of profielen) deelnemer(`u:${p.id}`, p.name);

    for (const rij of historie) {
      const naam = [rij.first_name, rij.last_name].filter(Boolean).join(' ').trim()
        || `Historische rij ${rij.source_row}`;
      const sleutel = bepaalSleutel(rij.linked_user_id, naam);
      const item = deelnemer(sleutel, naam);
      item.historisch += Number(rij.historic_total) || 0;
      if (sleutel.startsWith('n:')) item.nietGekoppeld = true;
    }

    const lesDatum = new Map(lessen.map(l => [String(l.id), l.lesson_date]));
    // Een deelnemer telt maximaal één keer per afgesloten training.
    const uniekeRegistraties = new Map();
    for (const rij of aanwezigheid) {
      const sleutel = bepaalSleutel(rij.participant_user_id, rij.participant_name);
      const uniek = `${rij.closed_lesson_id}|${sleutel}`;
      uniekeRegistraties.set(uniek, { ...rij, sleutel });
    }
    for (const rij of uniekeRegistraties.values()) {
      const datum = lesDatum.get(String(rij.closed_lesson_id));
      if (!datum || datum < START_DATUM || rij.present !== true) continue;
      deelnemer(rij.sleutel, rij.participant_name).datums.push(datum);
    }
    return [...deelnemers.values()].sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));
  }

  function maakTabel(koppen, rijen) {
    if (!rijen.length) return '<p>Geen registraties voor dit overzicht.</p>';
    return `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;text-align:left">
      <thead><tr>${koppen.map(k => `<th style="padding:8px;border-bottom:1px solid #aaa">${veilig(k)}</th>`).join('')}</tr></thead>
      <tbody>${rijen.map(r => `<tr>${r.map(c => `<td style="padding:8px;border-bottom:1px solid #ddd">${veilig(c)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  }

  function csvDownload(bestandsnaam, koppen, rijen) {
    const cel = (waarde) => {
      let tekst = String(waarde ?? '');
      // Voorkom dat Excel deelnemersnamen als formules uitvoert.
      if (/^[\s]*[=+@\-]/.test(tekst) && !/^-?\d+(?:[.,]\d+)?$/.test(tekst.trim())) tekst = `'${tekst}`;
      return `"${tekst.replace(/"/g, '""')}"`;
    };
    const inhoud = '\ufeff' + [koppen, ...rijen].map(r => r.map(cel).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([inhoud], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = bestandsnaam;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function tekenOverzichten() {
    const vak = document.getElementById('dscReportContent');
    const invoer = document.getElementById('dscReportDatum');
    if (!vak || !invoer || !gegevens) return;
    const maandag = weekMaandag(invoer.value || datumString(new Date()));
    const zondag = plusDagen(maandag, 6);
    const weekRijen = gegevens.map(d => [d.naam, d.datums.filter(x => x >= maandag && x <= zondag).length])
      .filter(r => r[1] > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'nl'));
    const totaalRijen = gegevens.map(d => [
      d.naam + (d.nietGekoppeld ? ' (historie niet gekoppeld)' : ''),
      d.historisch, d.datums.length, d.historisch + d.datums.length
    ]);
    vak.innerHTML = `
      <h4>📅 Weekoverzicht: ${nlDatum(maandag)} t/m ${nlDatum(zondag)}</h4>
      <p><strong>${weekRijen.reduce((som, r) => som + r[1], 0)}</strong> aanwezigheden, verdeeld over <strong>${weekRijen.length}</strong> deelnemers.</p>
      ${maakTabel(['Deelnemer', 'Trainingen deze week'], weekRijen)}
      <button type="button" class="secondary" data-dsc-rapport="week" style="margin:12px 0 24px">⬇️ Weekoverzicht downloaden (Excel/CSV)</button>
      <h4>📊 Totaaloverzicht per deelnemer</h4>
      ${maakTabel(['Deelnemer', 'Oude Excel', 'Sinds 5 oktober', 'Totaal'], totaalRijen)}
      <button type="button" class="secondary" data-dsc-rapport="totaal" style="margin-top:12px">⬇️ Totaaloverzicht downloaden (Excel/CSV)</button>
      ${gegevens.some(d => d.nietGekoppeld) ? '<p style="font-size:.85em">Let op: sommige historische namen zijn nog niet gekoppeld aan een app-account. Controleer deze voordat je totalen samenvoegt.</p>' : ''}
    `;
    vak.querySelector('[data-dsc-rapport="week"]').onclick = () => csvDownload(
      `DSC-week-${maandag}.csv`, ['Deelnemer', 'Week van', 'Week t/m', 'Aanwezig'],
      weekRijen.map(([naam, aantal]) => [naam, maandag, zondag, aantal])
    );
    vak.querySelector('[data-dsc-rapport="totaal"]').onclick = () => csvDownload(
      `DSC-totaal-${datumString(new Date())}.csv`,
      ['Deelnemer', 'Historisch', 'Sinds 5 oktober 2026', 'Totaal'], totaalRijen
    );
  }

  async function openRapport(ververs = false) {
    const status = document.getElementById('dscReportStatus');
    const vak = document.getElementById('dscReportContent');
    if (!status || !vak || bezig) return;
    if (ververs) gegevens = null;
    if (!gegevens) {
      bezig = true;
      status.textContent = 'Gegevens laden…';
      try {
        gegevens = await haalGegevensOp();
        status.textContent = 'Bijgewerkt. Alleen afgesloten trainingen tellen mee.';
      } catch (fout) {
        console.error('Aanwezigheidsoverzichten:', fout);
        status.textContent = `Ophalen mislukt: ${fout.message}`;
        bezig = false;
        return;
      }
      bezig = false;
    }
    tekenOverzichten();
  }

  function plaatsRapport() {
    if (!isAdmin || document.getElementById('dscRapportBlok')) return;
    const lessenVak = document.getElementById('adminLessons');
    if (!lessenVak?.parentNode) return;
    const blok = document.createElement('section');
    blok.id = 'dscRapportBlok';
    blok.style.cssText = 'padding:16px;margin:16px 0;border:1px solid #bbb;border-radius:12px';
    blok.innerHTML = `
      <h3>📊 Aanwezigheidsoverzichten</h3>
      <p>Weekoverzicht en totaal per deelnemer. Alleen afgesloten trainingen tellen mee.</p>
      <label>Datum in de gewenste week: <input id="dscReportDatum" type="date" value="${datumString(new Date())}" /></label>
      <button type="button" class="secondary" id="dscReportOpen">Bekijk overzichten</button>
      <button type="button" class="secondary" id="dscReportVervers">↻ Vernieuwen</button>
      <p id="dscReportStatus" style="font-size:.9em"></p>
      <div id="dscReportContent"></div>
    `;
    lessenVak.parentNode.insertBefore(blok, lessenVak);
    blok.querySelector('#dscReportOpen').addEventListener('click', () => openRapport());
    blok.querySelector('#dscReportVervers').addEventListener('click', () => openRapport(true));
    blok.querySelector('#dscReportDatum').addEventListener('change', tekenOverzichten);
  }

  // Sluit aan op de bestaande Beheer-render, zonder die te vervangen.
  const origineleRenderAdminVoorRapport = renderAdmin;
  renderAdmin = async function (...args) {
    const resultaat = await origineleRenderAdminVoorRapport.apply(this, args);
    plaatsRapport();
    return resultaat;
  };
  plaatsRapport();
})();


/*
 * DIEGOSPORTCOACH
 * Meerdere mededelingen + rapport in Beheer
 *
 * Helemaal onderaan app.js toevoegen.
 * Bestaande code laten staan.
 *
 * Vereist een id-kolom in de tabel announcements
 * en beheerdersrechten in Supabase.
 */

(() => {
  let bewerkId = null;
  let adminBerichten = [];

  const datumVandaag = () => {
    const d = new Date();

    return (
      `${d.getFullYear()}-` +
      `${String(d.getMonth() + 1).padStart(2, '0')}-` +
      `${String(d.getDate()).padStart(2, '0')}`
    );
  };

  const schoon = waarde =>
    String(waarde ?? '').replace(/[&<>"']/g, teken => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[teken]));


  /* =========================
     MEDEDELINGEN VOOR KLANTEN
  ========================= */

  let noticeRequest = 0;
  let noticeUser = null;
  let noticeKeys = [];
  let noticeRead = new Set();
  const noticeButton = $('#dscNewAnnouncement');
  const noticeDetails = $('#announcementBox details');
  function updateNotice() {
    if (!noticeButton) return;
    const count = session?.user?.id === noticeUser ? noticeKeys.filter(k => !noticeRead.has(k)).length : 0;
    noticeButton.hidden = !count;
    $('#dscUnreadCount').textContent = count > 99 ? '99+' : String(count);
    $('#dscNewAnnouncementLabel').textContent = count === 1 ? 'NIEUW BERICHT!' : 'NIEUWE BERICHTEN!';
    noticeButton.setAttribute('aria-label', `${count} ongelezen mededelingen bekijken`);
  }
  function markNoticesRead() {
    if (!noticeUser || session?.user?.id !== noticeUser) return;
    noticeKeys.forEach(k => noticeRead.add(k));
    try { localStorage.setItem('dsc-ann-read-v1:' + noticeUser, JSON.stringify([...noticeRead])); } catch (_) {}
    updateNotice();
  }
  noticeDetails?.querySelector('summary')?.addEventListener('click', () => {
    if (!noticeDetails.open) markNoticesRead();
  });
  noticeButton?.addEventListener('click', () => {
    if (noticeDetails) noticeDetails.open = true;
    markNoticesRead();
  });
  function refreshNotices() {
    if (!session?.user || isPasswordRecovery || document.visibilityState !== 'visible') return;
    if ($('#appView')?.classList.contains('hidden')) return;
    toonAlleMededelingen().catch(e => console.error('Mededelingen vernieuwen:', e));
  }
  document.addEventListener('visibilitychange', refreshNotices);
  window.addEventListener('pageshow', refreshNotices);
  window.addEventListener('focus', refreshNotices);
  setInterval(refreshNotices, 30000);
  supabaseClient.auth.onAuthStateChange((_event, nextSession) => {
    if (nextSession?.user?.id !== noticeUser) {
      ++noticeRequest;
      noticeUser = null;
      noticeKeys = [];
      noticeRead = new Set();
      if (noticeButton) noticeButton.hidden = true;
      if (noticeDetails) noticeDetails.open = false;
    }
  });

  async function toonAlleMededelingen() {
    const vak = document.getElementById(
      'announcementBox'
    );

    if (!vak || !session?.user) return;

    const userId = session.user.id;
    const request = ++noticeRequest;
    const vandaag = datumVandaag();

    const { data, error } = await supabaseClient
      .from('announcements')
      .select(
        'id,title,message,starts_at,ends_at,created_at'
      )
      .eq('active', true)
      .lte('starts_at', vandaag)
      .or(
        `ends_at.is.null,ends_at.gte.${vandaag}`
      )
      .order('created_at', {
        ascending: false
      })
      .limit(100);

    if (request !== noticeRequest || session?.user?.id !== userId) return;
    if (error) {
      console.error(
        'Mededelingen ophalen:',
        error
      );
      return;
    }

    const oudeTitel = vak.querySelector(
      '#announcementTitle'
    );

    const oudeTekst = vak.querySelector(
      '#announcementMessage'
    );

    if (oudeTitel) {
      oudeTitel.style.display = 'none';
    }

    if (oudeTekst) {
      oudeTekst.style.display = 'none';
    }

    let lijst = vak.querySelector(
      '#dscAlleMededelingen'
    );

    if (!lijst) {
      lijst = document.createElement('div');
      lijst.id = 'dscAlleMededelingen';
      vak.appendChild(lijst);
    }

    lijst.innerHTML = (data || [])
      .map((bericht, index) => `
        <article style="
          padding:12px 0;
          border-bottom:${
            index < data.length - 1
              ? '1px solid #ddd'
              : '0'
          };
        ">
          <strong style="
            display:block;
            margin-bottom:5px;
          ">
            ${schoon(bericht.title)}
          </strong>
<div style="white-space:pre-line; overflow-wrap:anywhere; text-align:left;">${schoon(bericht.message).trim()}</div>
        </article>
      `)
      .join('');

    vak.classList.toggle('hidden', !(data || []).length);
    if (noticeUser !== userId) {
      noticeUser = userId;
      noticeRead = new Set();
      try { noticeRead = new Set(JSON.parse(localStorage.getItem('dsc-ann-read-v1:' + userId) || '[]')); } catch (_) {}
      if (noticeDetails) noticeDetails.open = false;
    }
    noticeKeys = (data || []).map(b => JSON.stringify([b.id,b.created_at,b.title,b.message,b.starts_at,b.ends_at]));
    updateNotice();
  }


  /* =========================
     MEDEDELINGEN OPNIEUW LADEN
  ========================= */

  const oorspronkelijkLoadData = loadData;

  loadData = async function (...args) {
    const resultaat =
      await oorspronkelijkLoadData.apply(
        this,
        args
      );

    if (args[0]?.deferOptional) {
      toonAlleMededelingen().catch(error => console.error('Mededelingen laden:', error));
    } else {
      await toonAlleMededelingen();
    }

    return resultaat;
  };


  /* =========================
     RAPPORT NAAR BEHEER
  ========================= */

  function zetRapportInBeheer() {
    if (!isAdmin) return;

    const beheer = document.getElementById(
      'adminView'
    );

    const rapport = document.getElementById(
      'dscRapportBlok'
    );

    if (!beheer || !rapport) return;

    const trainingDetails = [
      ...beheer.querySelectorAll('details')
    ].find(details =>
      /trainingsadministratie/i.test(
        details.querySelector('summary')
          ?.textContent || ''
      )
    );

   const bestemming =
  trainingDetails?.querySelector('section') ||
  trainingDetails ||
  beheer;

    if (rapport.parentElement !== bestemming) {
      bestemming.appendChild(rapport);
    }
  }


  /* =========================
     MEDEDELINGEN IN BEHEER
  ========================= */

  function mededelingenVak() {
    const invoer = document.getElementById(
      'adminAnnouncementTitle'
    );

    if (!invoer || !isAdmin) return null;

    const details = invoer.closest('details');

    const ouder =
      details ||
      invoer.closest('.card') ||
      invoer.parentElement;

    if (!ouder) return null;

    let vak = document.getElementById(
      'dscMededelingenBeheerLijst'
    );

    if (!vak) {
      vak = document.createElement('section');

      vak.id = 'dscMededelingenBeheerLijst';

      vak.style.cssText = `
        margin:18px 0;
        padding:14px;
        border:1px solid #ddd;
        border-radius:12px;
      `;

      ouder.appendChild(vak);

      vak.addEventListener(
        'click',
        verwerkLijstKlik
      );
    }

    return vak;
  }


  /* =========================
     FORMULIER LEEGMAKEN
  ========================= */

  function resetFormulier() {
    bewerkId = null;

    for (const id of [
      'adminAnnouncementTitle',
      'adminAnnouncementMessage',
      'adminAnnouncementEnds'
    ]) {
      const veld = document.getElementById(id);

      if (veld) veld.value = '';
    }

    const begin = document.getElementById(
      'adminAnnouncementStarts'
    );

    if (begin) {
      begin.value = datumVandaag();
    }

    const actief = document.getElementById(
      'adminAnnouncementActive'
    );

    if (actief) {
      actief.checked = true;
    }

    const knop = document.getElementById(
      'saveAnnouncementBtn'
    );

    if (knop) {
      knop.textContent = 'Mededeling toevoegen';
    }
  }


  /* =========================
     ALLE MEDEDELINGEN LADEN
  ========================= */

  async function laadBeheerMededelingen() {
    const vak = mededelingenVak();

    if (!vak) return;

    vak.innerHTML = '<p>Mededelingen laden...</p>';

    const { data, error } = await supabaseClient
      .from('announcements')
      .select(
        'id,title,message,starts_at,ends_at,active,created_at'
      )
      .order('created_at', {
        ascending: false
      })
      .limit(200);

    if (error) {
      console.error(
        'Mededelingen in beheer:',
        error
      );

      vak.textContent =
        `Ophalen mislukt: ${error.message}`;

      return;
    }

    adminBerichten = data || [];

    const aantalActief = adminBerichten.filter(
      b => b.active
    ).length;

    vak.innerHTML = `
      <h3 style="margin:0 0 8px">
        📢 Geplaatste mededelingen
        (${adminBerichten.length})
      </h3>

      <p style="
        margin:0 0 12px;
        font-size:.9em;
      ">
        ${aantalActief} ingeschakeld.
        Alleen berichten binnen hun datumperiode
        verschijnen in de app.
      </p>

      ${
        adminBerichten.length
          ? adminBerichten.map(b => `
              <div style="
                padding:12px 0;
                border-top:1px solid #ddd;
                overflow-wrap:anywhere;
              ">

                <div style="
                  display:flex;
                  justify-content:space-between;
                  gap:8px;
                  align-items:start;
                ">

                  <strong>
                    ${schoon(b.title)}
                  </strong>

                  <span style="font-size:.8em">
                    ${
                      b.active
                        ? '🟢 Actief'
                        : '⚪ Uitgeschakeld'
                    }
                  </span>

                </div>

                <p style="
                  white-space:pre-wrap;
                  margin:7px 0;
                ">
                  ${schoon(b.message)}
                </p>

                <p style="
                  font-size:.8em;
                  color:#666;
                  margin:6px 0;
                ">
                  ${schoon(b.starts_at || '—')}
                  t/m
                  ${schoon(
                    b.ends_at || 'geen einddatum'
                  )}
                </p>

                <button
                  type="button"
                  class="secondary"
                  data-dsc-ann-edit="${schoon(b.id)}"
                >
                  ✏️ Bewerken
                </button>

                <button
                  type="button"
                  class="secondary"
                  data-dsc-ann-toggle="${schoon(b.id)}"
                >
                  ${
                    b.active
                      ? 'Verbergen'
                      : 'Activeren'
                  }
                </button>

                <button
                  type="button"
                  class="danger"
                  data-dsc-ann-delete="${schoon(b.id)}"
                >
                  Verwijderen
                </button>

              </div>
            `).join('')
          : `
            <p>
              Er zijn nog geen mededelingen geplaatst.
            </p>
          `
      }
    `;
  }


  /* =========================
     BEWERKEN / VERWIJDEREN
  ========================= */

  async function verwerkLijstKlik(event) {
    const knop = event.target.closest('button');

    if (!knop || !isAdmin) return;

    const id =
      knop.dataset.dscAnnEdit ||
      knop.dataset.dscAnnToggle ||
      knop.dataset.dscAnnDelete;

    if (!id) return;

    const bericht = adminBerichten.find(
      b => String(b.id) === String(id)
    );

    if (!bericht) return;

    if (knop.dataset.dscAnnEdit) {
      bewerkId = id;

      document.getElementById(
        'adminAnnouncementTitle'
      ).value = bericht.title || '';

      document.getElementById(
        'adminAnnouncementMessage'
      ).value = bericht.message || '';

      document.getElementById(
        'adminAnnouncementStarts'
      ).value = String(
        bericht.starts_at || ''
      ).slice(0, 10);

      document.getElementById(
        'adminAnnouncementEnds'
      ).value = String(
        bericht.ends_at || ''
      ).slice(0, 10);

      document.getElementById(
        'adminAnnouncementActive'
      ).checked = !!bericht.active;

      const opslaan = document.getElementById(
        'saveAnnouncementBtn'
      );

      if (opslaan) {
        opslaan.textContent = 'Wijzigingen opslaan';
      }

      document.getElementById(
        'adminAnnouncementTitle'
      ).scrollIntoView({
        behavior: 'smooth',
        block: 'center'
      });

      return;
    }

    if (
      knop.dataset.dscAnnDelete &&
      !confirm(
        `Mededeling "${bericht.title}" definitief verwijderen?`
      )
    ) {
      return;
    }

    knop.disabled = true;

    const isVerwijderen =
      !!knop.dataset.dscAnnDelete;

    const verzoek = isVerwijderen
      ? supabaseClient
          .from('announcements')
          .delete()
          .eq('id', id)
      : supabaseClient
          .from('announcements')
          .update({
            active: !bericht.active
          })
          .eq('id', id);

    const { error } = await verzoek;

    if (error) {
      knop.disabled = false;

      toast(
        `Aanpassen mislukt: ${error.message}`
      );

      return;
    }

    if (bewerkId === id) {
      resetFormulier();
    }

    await laadBeheerMededelingen();
    await loadData();

    toast(
      isVerwijderen
        ? 'Mededeling verwijderd'
        : 'Mededeling aangepast'
    );
  }


  /* =========================
     NIEUWE MEDEDELING OPSLAAN
  ========================= */

  async function slaMeerdereMededelingenOp() {
    if (!isAdmin || !session?.user) {
      toast('Geen beheerdersrechten');
      return;
    }

    const titel = document.getElementById(
      'adminAnnouncementTitle'
    )?.value.trim() || '';

    const tekst = document.getElementById(
      'adminAnnouncementMessage'
    )?.value.trim() || '';

    const begin = document.getElementById(
      'adminAnnouncementStarts'
    )?.value || datumVandaag();

    const einde = document.getElementById(
      'adminAnnouncementEnds'
    )?.value || null;

    const actief = !!document.getElementById(
      'adminAnnouncementActive'
    )?.checked;

    if (!titel || !tekst) {
      toast('Vul titel en bericht in');
      return;
    }

    if (einde && einde < begin) {
      toast(
        'Einddatum ligt vóór de begindatum'
      );
      return;
    }

    const knop = document.getElementById(
      'saveAnnouncementBtn'
    );

    if (knop) {
      knop.disabled = true;
    }

    try {
      const inhoud = {
        title: titel,
        message: tekst,
        starts_at: begin,
        ends_at: einde,
        active: actief
      };

      const { error } = bewerkId
        ? await supabaseClient
            .from('announcements')
            .update(inhoud)
            .eq('id', bewerkId)
        : await supabaseClient
            .from('announcements')
            .insert(inhoud);

      if (error) throw error;

      resetFormulier();

      await laadBeheerMededelingen();
      await loadData();

      toast('Mededeling opgeslagen');

    } catch (fout) {
      console.error(
        'Mededeling opslaan:',
        fout
      );

      toast(
        `Opslaan mislukt: ${fout.message}`
      );

    } finally {
      if (knop) {
        knop.disabled = false;
      }
    }
  }


  /* =========================
     BESTAANDE KNOPPEN KOPPELEN
  ========================= */

  const opslaanKnop = document.getElementById(
    'saveAnnouncementBtn'
  );

  if (opslaanKnop) {
    opslaanKnop.onclick =
      slaMeerdereMededelingenOp;
  }

  const wissenKnop = document.getElementById(
    'deleteAnnouncementBtn'
  );

  if (wissenKnop) {
    wissenKnop.textContent =
      'Formulier leegmaken';

    wissenKnop.onclick = event => {
      event.preventDefault();
      resetFormulier();
    };
  }


  /* =========================
     BEHEER BIJWERKEN
  ========================= */

  const voorgaandeRenderAdmin = renderAdmin;

  renderAdmin = async function (...args) {
    const resultaat =
      await voorgaandeRenderAdmin.apply(
        this,
        args
      );

    zetRapportInBeheer();

    await laadBeheerMededelingen();

    return resultaat;
  };

  zetRapportInBeheer();

})();


/* Sportprestaties beheer */
(() => {
  const fold = $('#dscSportAdminFold');
  const box = $('#dscSportRows');
  const status = $('#dscSportStatus');
  const search = $('#dscSportSearch');
  if (!fold || !box || !status || !search) return;
  let rows = [], accounts = [], busy = false, owner = null;
  const allowed = () => isAdmin && !!profile?.id;
  const message = t => { status.textContent = t; };
  function draw() {
    box.replaceChildren();
    if (!allowed() || owner !== profile.id) return;
    const query = search.value.trim().toLocaleLowerCase('nl');
    const matches = rows.filter(r => String(r.naam || '').toLocaleLowerCase('nl').includes(query));
    message(`${matches.length} deelnemers`);
    matches.forEach(r => {
      const card = document.createElement('div');
      card.style.cssText = 'border:1px solid #ddd;border-radius:14px;padding:12px;margin:10px 0';
      const name = document.createElement('strong'); name.textContent = r.naam || 'Onbekend';
      const info = document.createElement('p');
      info.textContent = `Oud: ${r.oude_trainingen ?? 0} · Nieuw: ${r.nieuwe_trainingen ?? 0} · Correctie: ${r.correctie ?? 0}`;
      const total = document.createElement('p'); total.textContent = `Totaal: ${r.totaal_trainingen ?? 0} trainingen`;
      total.style.cssText = 'font-weight:800;color:#a34f16';
      card.append(name, info, total);
      const controls = document.createElement('div'); controls.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
      for (const delta of [-1, 1]) {
        const b = document.createElement('button'); b.type='button'; b.className='secondary'; b.textContent=delta>0?'+1':'−1';
        b.disabled = busy || (!r.account_id && r.historisch_id == null) || (delta<0 && Number(r.totaal_trainingen)<=0);
        b.onclick=()=>change(r,delta); controls.append(b);
      }
      card.append(controls);
      if (!r.account_id && r.historisch_id != null) {
        const select = document.createElement('select'); select.style.cssText='width:100%;margin-top:10px';
        select.add(new Option('Kies klantaccount…',''));
        accounts.forEach(a=>select.add(new Option(a.name || a.id,a.id)));
        const b=document.createElement('button'); b.type='button'; b.className='secondary'; b.textContent='Koppel account'; b.disabled=busy;
        b.onclick=()=>{ if(select.value) link(r,select.value); else message('Kies eerst een account.'); };
        card.append(select,b);
      } else if(r.account_id) {
        const label=document.createElement('small'); label.textContent='✓ Account gekoppeld'; card.append(label);
      }
      box.append(card);
    });
  }
  async function load() {
    if (!allowed() || busy) return;
    busy=true; owner=profile.id; box.replaceChildren(); message('Sportprestaties laden…');
    const id=owner;
    try {
      const all=[];
      for(let offset=0;;offset+=1000){
        const {data,error}=await supabaseClient.rpc('dsc_admin_sportprestaties').order('persoon_id').range(offset,offset+999);
        if(error) throw error; all.push(...(data||[])); if((data||[]).length<1000) break;
      }
      const users=[];
      for(let offset=0;;offset+=1000){
        const {data,error}=await supabaseClient.from('profiles').select('id,name').order('id').range(offset,offset+999);
        if(error) throw error; users.push(...(data||[])); if((data||[]).length<1000) break;
      }
      if(!allowed() || profile.id!==id) return;
      rows=all.sort((a,b)=>String(a.naam||'').localeCompare(String(b.naam||''),'nl'));
      accounts=users.sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'nl'));
      busy=false; draw();
    } catch(e){ rows=[]; box.replaceChildren(); message('Ophalen mislukt: '+e.message); }
    finally {busy=false;}
  }
  async function change(r,delta){
    if(!allowed() || busy || owner!==profile.id) return;
    if(!confirm(`${r.naam}: ${delta>0?'+1':'−1'} training corrigeren?`)) return;
    busy=true; draw();
    try{
      const table=r.account_id?'profiles':'dsc_historical_attendance';
      const key=r.account_id?'id':'source_row'; const id=r.account_id||r.historisch_id;
      const {data,error}=await supabaseClient.from(table).select('manual_adjustment').eq(key,id).single();
      if(error) throw error;
      const old=data.manual_adjustment;
      let q=supabaseClient.from(table).update({manual_adjustment:Number(old||0)+delta}).eq(key,id);
      q=old==null?q.is('manual_adjustment',null):q.eq('manual_adjustment',old);
      const result=await q.select(key).single(); if(result.error) throw result.error;
      dscStatsGeladenVoor=null; busy=false; await load();
    }catch(e){busy=false;draw();message('Correctie mislukt: '+e.message);}
  }
  async function link(r,id){
    if(!allowed()||busy||owner!==profile.id) return;
    const a=accounts.find(x=>x.id===id); if(!a||!confirm(`${r.naam} koppelen aan ${a.name}?`)) return;
    busy=true;draw();
    try{
      const {error}=await supabaseClient.from('dsc_historical_attendance').update({linked_user_id:id}).eq('source_row',r.historisch_id).is('linked_user_id',null).select('source_row').single();
      if(error) throw error;
      dscStatsGeladenVoor=null;busy=false;await load();
    }catch(e){busy=false;draw();message('Koppelen mislukt: '+e.message);}
  }
  fold.addEventListener('toggle',()=>{if(fold.open) load();});
  search.addEventListener('input',()=>{if(!busy) draw();});
  $('#dscSportRefresh').addEventListener('click',load);
  const previous=showLogin;
  showLogin=function(...args){rows=[];accounts=[];owner=null;box.replaceChildren();fold.open=false;return previous.apply(this,args);};
})();

// Herlaad de gratis bijeenkomst bij terugkeer naar de app.
document.addEventListener('visibilitychange', () => {
  if(document.visibilityState === 'visible' && session?.user?.id){
    dscNY27LoadAndRender();
    if(isAdmin && !$('#adminView')?.classList.contains('hidden')) dscNY27RenderAdmin();
  }
});

// Alle bestaande knoppen en uitbreidingen zijn nu gekoppeld.
window.__DSC_APP_READY__ = true;
startApp();
