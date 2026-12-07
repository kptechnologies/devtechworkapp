/* DevTech Staff Portal — in-app voice and video calls in one-to-one chats (WebRTC).
   The portal passes each side's connection details through api.php by polling (inc/api_calls.php); the sound and
   picture go phone to phone, or through the relay set in config.php. One call at a time.
   Every call carries an audio and a video line from the start, so the camera can be turned on and off during a
   voice call without setting the call up again. A small data channel tells the other side when the camera or
   microphone goes on or off, and when the call is hung up. */
(() => {
  const { $, esc, api, toast, initials } = App;

  const POLL_SETUP_MS = 1200; // while ringing and connecting
  const POLL_LIVE_MS = 5000;  // during the call: keeps it alive on the server and notices a hang-up
  const ICE_WAIT_MS = 3000;   // longest wait for connection routes before sending what we have
  const CONNECT_MS = 25000;   // answered but not connected after this long: give up

  let call = null;            // the call in progress
  const handled = new Set();  // incoming calls already shown, so pulse doesn't ring for them twice

  const canCall = () => !!(window.RTCPeerConnection && navigator.mediaDevices?.getUserMedia && window.isSecureContext);
  const coarse = () => matchMedia('(pointer: coarse)').matches;
  const first = (name) => String(name || '').split(' ')[0];
  const fmtDur = (sec) => {
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  };
  const b64 = (s) => btoa(s);
  const camConstraints = (facing) => ({ facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } });

  /* ----------------------------------------------------------- sounds */
  // Browsers only allow sound after a tap on the page; the first tap sets it up.
  let actx = null;
  function audio() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
    } catch { /* no sound on this browser */ }
    return actx;
  }
  ['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, () => audio(), { once: true, capture: true }));

  /** Ring until the returned function is called: 'in' for an incoming call, 'back' for the caller while it rings. */
  function startTone(kind) {
    const ctx = audio();
    let stopped = false;
    let timer = 0;
    const notes = kind === 'in' ? [[784, 0, 0.16], [988, 0.18, 0.16], [784, 0.5, 0.16], [988, 0.68, 0.16]] : [[425, 0, 0.4], [425, 0.6, 0.4]];
    const vol = kind === 'in' ? 0.25 : 0.07;
    const every = kind === 'in' ? 2200 : 3000;
    const play = () => {
      if (stopped) return;
      if (ctx && ctx.state === 'running') {
        const t = ctx.currentTime;
        notes.forEach(([freq, at, len]) => {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.type = 'sine';
          o.frequency.value = freq;
          g.gain.setValueAtTime(0.0001, t + at);
          g.gain.exponentialRampToValueAtTime(vol, t + at + 0.02);
          g.gain.setValueAtTime(vol, t + at + len - 0.03);
          g.gain.exponentialRampToValueAtTime(0.0001, t + at + len);
          o.connect(g).connect(ctx.destination);
          o.start(t + at);
          o.stop(t + at + len + 0.02);
        });
      }
      if (kind === 'in') navigator.vibrate?.([400, 200, 400]);
      timer = setTimeout(play, every);
    };
    play();
    return () => { stopped = true; clearTimeout(timer); if (kind === 'in') navigator.vibrate?.(0); };
  }

  /* ----------------------------------------------------------- screen */
  function render(c) {
    const el = document.createElement('div');
    el.className = 'call-ui';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', `Call with ${c.name}`);
    el.innerHTML = `
      <video class="call-remote" playsinline autoplay muted></video>
      <audio class="call-audio" autoplay></audio>
      <button type="button" class="call-min" aria-label="Make the call small" title="Make the call small and keep using the portal"><i class="ti ti-arrows-diagonal-minimize-2"></i></button>
      <div class="call-who">
        <div class="call-av">${esc(initials(c.name))}</div>
        <div class="call-txt"><div class="call-name">${esc(c.name)}</div><div class="call-status" aria-live="polite"></div></div>
        <div class="call-note"></div>
      </div>
      <video class="call-self" playsinline autoplay muted></video>
      <div class="call-bar"></div>`;
    document.body.appendChild(el);
    c.el = el;
    $('.call-min', el).addEventListener('click', (e) => { e.stopPropagation(); el.classList.add('mini'); });
    // Small: tap it to make it big again. Over: tap to close it now.
    el.addEventListener('click', (e) => {
      if (el.classList.contains('over')) el.remove();
      else if (el.classList.contains('mini') && !e.target.closest('.call-bar')) el.classList.remove('mini');
    });
    $('.call-bar', el).addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b && !c.ended) act(c, b.dataset.act); });
    drawBar(c);
  }

  function drawBar(c) {
    const bar = $('.call-bar', c.el);
    bar.innerHTML = c.phase === 'incoming' ? `
        <button type="button" class="call-btn call-end" data-act="decline"><i class="ti ti-phone-off"></i><span>Decline</span></button>
        <button type="button" class="call-btn call-accept" data-act="accept"><i class="ti ti-${c.video ? 'video' : 'phone'}"></i><span>Answer</span></button>`
      : `
        <button type="button" class="call-btn" data-act="mic"></button>
        <button type="button" class="call-btn" data-act="cam"></button>
        <button type="button" class="call-btn" data-act="flip"><i class="ti ti-camera-rotate"></i><span>Flip</span></button>
        <button type="button" class="call-btn call-end" data-act="end"><i class="ti ti-phone-off"></i><span>End</span></button>`;
    draw(c);
  }

  /** Buttons, videos and notes from the call's current state. */
  function draw(c) {
    const el = c.el;
    if (!el || c.ended) return;
    el.classList.toggle('has-video', c.phase === 'live' && !!c.remoteCam);
    el.classList.toggle('has-self', !!c.camOn);
    $('.call-min', el).hidden = c.phase === 'incoming';
    const mic = $('[data-act=mic]', el);
    if (mic) {
      mic.innerHTML = `<i class="ti ti-microphone${c.muted ? '-off' : ''}"></i><span>${c.muted ? 'Unmute' : 'Mute'}</span>`;
      mic.classList.toggle('off', !!c.muted);
      mic.setAttribute('aria-pressed', c.muted ? 'true' : 'false');
      mic.disabled = !c.mic;
    }
    const cam = $('[data-act=cam]', el);
    if (cam) {
      cam.innerHTML = `<i class="ti ti-video${c.camOn ? '' : '-off'}"></i><span>Camera</span>`;
      cam.classList.toggle('off', !c.camOn);
      cam.setAttribute('aria-pressed', c.camOn ? 'true' : 'false');
      cam.disabled = !c.videoTx;
    }
    const flip = $('[data-act=flip]', el);
    if (flip) flip.hidden = !(c.camOn && coarse());
    $('.call-note', el).textContent = c.phase === 'live' && c.remoteMicOff ? `${first(c.name)}'s microphone is off` : '';
  }

  function setStatus(c, text) {
    const s = c.el && $('.call-status', c.el);
    if (s) s.textContent = text;
  }

  function attachSelf(c) {
    const v = c.el && $('.call-self', c.el);
    if (!v) return;
    v.srcObject = c.cam ? new MediaStream([c.cam]) : null;
    v.classList.toggle('mirror', c.facing === 'user');
  }

  function attachRemote(c) {
    const v = $('.call-remote', c.el);
    const a = $('.call-audio', c.el);
    if (v.srcObject !== c.remote) v.srcObject = c.remote;
    if (a.srcObject !== c.remote) a.srcObject = c.remote;
    a.play?.().catch(() => {});
  }

  /* ----------------------------------------------------------- media */
  const mediaError = (e) => ({
    NotAllowedError: 'Allow the microphone for the portal to make calls.',
    SecurityError: 'Allow the microphone for the portal to make calls.',
    NotFoundError: 'No microphone found on this device.',
    NotReadableError: 'The microphone is being used by another app.',
  })[e?.name];
  const errorText = (e) => mediaError(e) || e?.message || 'The call could not be set up. Try again.';

  /** Microphone, and the camera for a video call (a voice call if the camera can't start). */
  async function getMedia(c, video) {
    const audioOpts = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    let s;
    try {
      s = await navigator.mediaDevices.getUserMedia({ audio: audioOpts, video: video ? camConstraints(c.facing) : false });
    } catch (e) {
      if (!video) throw e;
      s = await navigator.mediaDevices.getUserMedia({ audio: audioOpts });
      toast('The camera didn\'t start, so this is a voice call. You can try the camera button.', true);
    }
    c.local = s;
    c.mic = s.getAudioTracks()[0] || null;
    c.cam = s.getVideoTracks()[0] || null;
    c.camOn = !!c.cam;
    attachSelf(c);
  }

  function stopMedia(c) {
    c.local?.getTracks().forEach((t) => t.stop());
    c.cam?.stop();
  }

  /** True (and tidies up) when the call was ended while we were waiting on something. */
  function gone(c) {
    if (!c.ended) return false;
    stopMedia(c);
    try { c.pc?.close(); } catch { /* closed */ }
    return true;
  }

  async function makePc(c) {
    const cfg = await api('call_config');
    c.relay = !!cfg.relay;
    const pc = new RTCPeerConnection({ iceServers: cfg.ice });
    c.pc = pc;
    c.dc = pc.createDataChannel('ctl', { negotiated: true, id: 0 });
    c.dc.onopen = () => sendState(c);
    c.dc.onmessage = (e) => onPeer(c, e.data);
    c.remote = new MediaStream();
    pc.ontrack = (e) => { c.remote.addTrack(e.track); attachRemote(c); };
    pc.onconnectionstatechange = () => onConn(c);
    return pc;
  }

  /** Wait until the browser has found its routes (or ICE_WAIT_MS), so the whole description goes in one message. */
  const iceDone = (pc) => new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') { resolve(); return; }
    const t = setTimeout(resolve, ICE_WAIT_MS);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); resolve(); } });
  });

  function sendState(c) {
    if (c.dc?.readyState === 'open') c.dc.send(JSON.stringify({ t: 'state', cam: !!c.camOn, mic: !c.muted }));
  }

  function onPeer(c, raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'state') { c.remoteCam = !!m.cam; c.remoteMicOff = m.mic === false; draw(c); }
    if (m.t === 'bye') finish(c, 'Call ended', false);
  }

  const noConnect = (c) => 'Couldn\'t connect the call. Check your internet and try again.'
    + (!c.relay && App.isAdmin() ? ' (No call relay is set up yet: see "calls" in config.php.)' : '');

  function onConn(c) {
    if (c.ended) return;
    const st = c.pc.connectionState;
    if (st === 'connected') {
      clearTimeout(c.lostTimer);
      clearTimeout(c.connTimer);
      c.reconnecting = false;
      if (c.phase !== 'live') {
        c.phase = 'live';
        c.startedAt = Date.now();
        clearInterval(c.clock);
        c.clock = setInterval(() => { if (!c.reconnecting) setStatus(c, fmtDur((Date.now() - c.startedAt) / 1000)); }, 1000);
        keepAwake(c);
      }
      setStatus(c, fmtDur((Date.now() - c.startedAt) / 1000));
      draw(c);
    } else if (st === 'disconnected' && c.phase === 'live') {
      c.reconnecting = true;
      setStatus(c, 'Reconnecting…');
      clearTimeout(c.lostTimer);
      c.lostTimer = setTimeout(() => finish(c, 'The call dropped'), 20000);
    } else if (st === 'failed') {
      finish(c, c.phase === 'live' ? 'The call dropped' : noConnect(c));
    }
  }

  function connectWatch(c) {
    clearTimeout(c.connTimer);
    c.connTimer = setTimeout(() => { if (c.phase !== 'live') finish(c, noConnect(c)); }, CONNECT_MS);
  }

  /** Keep the screen on during a video call. */
  function keepAwake(c) {
    if (!c.camOn && !c.remoteCam && !c.video) return;
    if (c.wake || !navigator.wakeLock) return;
    navigator.wakeLock.request('screen').then((l) => { c.wake = l; }).catch(() => {});
  }

  /* ----------------------------------------------------------- server */
  function poll(c) {
    clearTimeout(c.timer);
    const tick = async () => {
      if (c.ended || !c.id) return;
      try {
        const r = await api('call_get', { query: { id: c.id } });
        if (!c.ended) await onState(c, r.call);
      } catch (e) {
        if (e.status === 404) { finish(c, 'Call ended', false); return; }
      }
      if (!c.ended) c.timer = setTimeout(tick, c.phase === 'live' ? POLL_LIVE_MS : POLL_SETUP_MS);
    };
    c.timer = setTimeout(tick, POLL_SETUP_MS);
  }

  async function onState(c, s) {
    if (s.status === 'ringing') return;
    if (s.status === 'active') {
      if (c.mine && !c.answered && s.answer) {
        c.answered = true;
        c.stopTone?.();
        setStatus(c, 'Connecting…');
        try {
          await c.pc.setRemoteDescription({ type: 'answer', sdp: s.answer });
          connectWatch(c);
        } catch (e) { finish(c, errorText(e)); }
      } else if (!c.mine && c.phase === 'incoming') {
        finish(c, 'Answered on another device', false);
      }
      return;
    }
    finish(c, {
      declined: c.mine ? `${first(c.name)} declined the call` : 'Call declined',
      missed: c.mine ? 'No answer' : `Missed call from ${first(c.name)}`,
      busy: `${first(c.name)} is on another call`,
    }[s.status] || 'Call ended', false);
  }

  /* ----------------------------------------------------------- calls */
  /** Call the other person in a one-to-one chat. chat: { id, title }. */
  async function startCall(chat, video) {
    if (call) { toast('You are already on a call.', true); call.el?.classList.remove('mini'); return; }
    if (!canCall()) { toast('This browser can\'t make calls. Use Chrome, or the DevTech app.', true); return; }
    audio();
    const c = { chatId: chat.id, name: chat.title, mine: true, video, phase: 'out', facing: 'user' };
    call = c;
    render(c);
    setStatus(c, 'Starting…');
    try {
      await getMedia(c, video);
      if (gone(c)) return;
      const pc = await makePc(c);
      if (gone(c)) return;
      c.audioTx = pc.addTransceiver(c.mic, { direction: 'sendrecv' });
      c.videoTx = pc.addTransceiver(c.cam || 'video', { direction: 'sendrecv' });
      draw(c);
      await pc.setLocalDescription(await pc.createOffer());
      await iceDone(pc);
      if (gone(c)) return;
      setStatus(c, 'Calling…');
      const r = await api('call_start', { data: { chat_id: c.chatId, video: c.camOn ? 1 : 0, offer: b64(pc.localDescription.sdp) } });
      if (r.busy) { finish(c, r.message, false); return; }
      c.id = r.call.id;
      if (c.ended) { api('call_end', { data: { id: c.id } }).catch(() => {}); return; }
      setStatus(c, 'Ringing…');
      c.stopTone = startTone('back');
      poll(c);
    } catch (e) {
      finish(c, errorText(e));
    }
  }

  /** A call ringing for me, from pulse or chat_sync. */
  function incoming(inc) {
    if (!inc || !App.user || handled.has(inc.id) || call) return;
    handled.add(inc.id);
    const c = { id: inc.id, chatId: inc.chat_id, name: inc.from, mine: false, video: inc.video, phase: 'incoming', facing: 'user' };
    call = c;
    render(c);
    setStatus(c, `Incoming ${inc.video ? 'video' : 'voice'} call`);
    c.stopTone = startTone('in');
    poll(c); // notices the caller hanging up
  }

  async function accept(c) {
    if (c.accepting) return;
    c.accepting = true;
    c.stopTone?.();
    c.phase = 'out';
    drawBar(c);
    setStatus(c, 'Connecting…');
    clearAlert(c.id);
    try {
      await getMedia(c, c.video);
      if (gone(c)) return;
      const r = await api('call_get', { query: { id: c.id } });
      if (gone(c)) return;
      if (r.call.status !== 'ringing' || !r.call.offer) {
        finish(c, r.call.status === 'active' ? 'Answered on another device' : 'Call ended', false);
        return;
      }
      const pc = await makePc(c);
      if (gone(c)) return;
      await pc.setRemoteDescription({ type: 'offer', sdp: r.call.offer });
      for (const t of pc.getTransceivers()) {
        const kind = t.receiver.track?.kind;
        if (kind === 'audio' && !c.audioTx) { c.audioTx = t; await t.sender.replaceTrack(c.mic); }
        else if (kind === 'video' && !c.videoTx) { c.videoTx = t; if (c.cam) await t.sender.replaceTrack(c.cam); }
        else continue;
        t.direction = 'sendrecv';
      }
      draw(c);
      await pc.setLocalDescription(await pc.createAnswer());
      await iceDone(pc);
      if (gone(c)) return;
      await api('call_answer', { data: { id: c.id, answer: b64(pc.localDescription.sdp) } });
      c.answered = true;
      connectWatch(c);
    } catch (e) {
      finish(c, errorText(e), e.status !== 409);
    }
  }

  function act(c, a) {
    if (a === 'accept') accept(c);
    else if (a === 'decline') finish(c, null);
    else if (a === 'end') finish(c, c.phase === 'live' ? 'Call ended' : null);
    else if (a === 'mic' && c.mic) { c.muted = !c.muted; c.mic.enabled = !c.muted; sendState(c); draw(c); }
    else if (a === 'cam') toggleCam(c);
    else if (a === 'flip') flipCam(c);
  }

  async function toggleCam(c) {
    if (!c.videoTx || c.camBusy) return;
    c.camBusy = true;
    try {
      if (c.camOn) {
        await c.videoTx.sender.replaceTrack(null);
        c.cam?.stop();
        c.cam = null;
        c.camOn = false;
      } else {
        const s = await navigator.mediaDevices.getUserMedia({ video: camConstraints(c.facing) });
        if (c.ended) { s.getTracks().forEach((t) => t.stop()); return; }
        c.cam = s.getVideoTracks()[0];
        await c.videoTx.sender.replaceTrack(c.cam);
        c.camOn = true;
        keepAwake(c);
      }
    } catch (e) {
      toast(e.name === 'NotAllowedError' ? 'Allow the camera for the portal to turn it on.' : 'Couldn\'t start the camera.', true);
    } finally { c.camBusy = false; }
    attachSelf(c);
    sendState(c);
    draw(c);
  }

  async function flipCam(c) {
    if (!c.camOn || c.camBusy) return;
    c.camBusy = true;
    const facing = c.facing === 'user' ? 'environment' : 'user';
    try {
      c.cam?.stop(); // many phones can't open both cameras at once
      const s = await navigator.mediaDevices.getUserMedia({ video: camConstraints(facing) });
      c.cam = s.getVideoTracks()[0];
      c.facing = facing;
      await c.videoTx.sender.replaceTrack(c.cam);
    } catch {
      toast('Couldn\'t switch the camera.', true);
      c.cam = null;
      c.camOn = false;
      c.videoTx.sender.replaceTrack(null).catch(() => {});
    } finally { c.camBusy = false; }
    attachSelf(c);
    sendState(c);
    draw(c);
  }

  /** Close the phone alert for this call (it was answered or declined here). */
  function clearAlert(id) {
    if (!id || !navigator.serviceWorker) return;
    navigator.serviceWorker.ready.then((r) => r.getNotifications({ tag: 'call-' + id }))
      .then((ns) => ns.forEach((n) => n.close())).catch(() => {});
  }

  /** End the call here: tell the server (unless it told us), stop everything, show msg for a moment. */
  function finish(c, msg, tell = true) {
    if (c.ended) return;
    c.ended = true;
    if (tell && c.id) api('call_end', { data: { id: c.id } }).catch(() => {});
    try { if (c.dc?.readyState === 'open') c.dc.send(JSON.stringify({ t: 'bye' })); } catch { /* closing anyway */ }
    c.stopTone?.();
    [c.timer, c.lostTimer, c.connTimer].forEach((t) => clearTimeout(t));
    clearInterval(c.clock);
    stopMedia(c);
    try { c.pc?.close(); } catch { /* closed */ }
    c.wake?.release().catch(() => {});
    clearAlert(c.id);
    if (call === c) call = null;
    App.chatRefresh?.(); // the call's line shows in the chat straight away
    if (!c.el) return;
    c.el.classList.remove('has-video', 'has-self', 'mini');
    c.el.classList.add('over');
    $('.call-bar', c.el).innerHTML = '';
    $('.call-note', c.el).textContent = '';
    if (!msg) { c.el.remove(); return; }
    setStatus(c, msg);
    setTimeout(() => c.el.remove(), msg.length > 40 ? 5000 : 2000);
  }

  // Closing or reloading the page hangs up (the server would notice anyway, a bit later).
  window.addEventListener('pagehide', () => {
    if (!call?.id || call.ended) return;
    const f = new FormData();
    f.append('_csrf', App.csrf);
    f.append('payload', JSON.stringify({ id: call.id }));
    navigator.sendBeacon('api.php?action=call_end', f);
  });

  // With the portal on screen the service worker hands an incoming call to the page instead of a phone alert.
  navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.call && App.user) App.poll?.(); });

  Object.assign(App, { canCall, startCall, callIncoming: incoming });
})();
