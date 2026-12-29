import { loadCampus } from './campus.js?v=3';
import { GuidedWalk, H, W, clamp, entrance, locationName, places, rad } from './navigation.js';

const el = id => document.getElementById(id);
const canvas = el('campus'), load = el('load');
const plan = el('planDialog'), help = el('helpDialog');
const play = el('playButton'), use = el('interact'), stick = el('joystick');
const review = new URLSearchParams(location.search).has('review');
const controls = new Set(['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight']);
const icon = (button,name) => button.querySelector('use').setAttribute('href','#'+name);
const mouseLook = () => document.pointerLockElement === canvas;
let noticeTimer;

function notify(text) {
  const notice = el('notice');
  clearTimeout(noticeTimer);
  notice.textContent = text;
  notice.hidden = false;
  noticeTimer = setTimeout(() => { notice.hidden=true; },2300);
}

function visit(campus) {
  const v = campus.visitor, keys = new Set(), samples = [];
  let guide = null, last = 0, frame = 0, focus = null, drag = null;
  let joystick = null, forward = 0, right = 0, sprint = 0, resized = false;
  const down = code => Number(keys.has(code));
  const narrow = () => canvas.clientWidth < canvas.clientHeight;

  function jump(pose) {
    stopGuide();
    if (pose===entrance && narrow()) pose = [12.55,4.1,1.53,166,-5.5];
    if (!v.place(pose)) notify('This spot is blocked. Try another room.');
    request();
  }
  function display() {
    const room = locationName(v.x,v.y);
    if (el('location').textContent!==room) el('location').textContent = room;
    focus = guide ? null : v.focus();
    use.hidden = !focus;
    if (focus) {
      const message = `${focus.goal ? 'Close' : 'Open'} ${focus.name}`;
      if (use.querySelector('span').textContent!==message) use.querySelector('span').textContent = message;
    }
    el('aim').hidden = !mouseLook();
  }
  function guideButtons() {
    const running = guide && !guide.paused;
    el('controls').hidden = Boolean(guide);
    el('stopButton').hidden = !guide;
    const label = guide ? (running ? 'Pause walk' : 'Resume walk') : 'Walk to Room 4';
    play.querySelector('span').textContent = label;
    play.setAttribute('aria-label',guide ? label : 'Guided walk to Room 4');
    play.title = guide ? label : 'Guided walk from reception to Room 4';
    icon(play,running ? 'pause' : 'play');
  }
  function stopGuide() {
    if (guide) {
      guide = null;
      guideButtons();
      request();
    }
  }
  function playGuide() {
    if (mouseLook()) document.exitPointerLock();
    if (!guide) {
      clearInputs();
      guide = new GuidedWalk(v);
    } else guide.paused = !guide.paused;
    guideButtons();
    request();
  }
  function open(door) {
    if (door && v.reachable(door)) {
      stopGuide();
      door.toggle();
      request();
    }
  }
  function request() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
  }
  function tick(now) {
    if (el('tour').inert) return;
    if (resized) {
      campus.viewport();
      resized = false;
    }
    // A throttled tab can deliver 100 ms frames. Keep the door collision
    // step short without losing travel time, and cap catch-up after a stall.
    const elapsed = last ? clamp((now-last)/1000,0,.13) : 1/60;
    const steps = elapsed>.065 ? 2 : 1;
    const dt = elapsed/steps;
    if (review && last) samples.push(now-last);
    last = now;
    const turn = down('ArrowLeft')-down('ArrowRight');
    const y = forward+down('KeyW')-down('KeyS')+down('ArrowUp')-down('ArrowDown');
    const x = right+down('KeyD')-down('KeyA');
    const boost = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1 : sprint;
    const speed = (1.41+2.19*boost)*dt/Math.max(1,Math.hypot(x,y));
    let moved = false, walking = false;
    for (let i=0; i<steps; i++) {
      if (guide && !guide.advance(dt)) stopGuide();
      const previousX = v.x, previousY = v.y;
      v.yaw += turn*dt*1.78;
      if (x || y) v.walk(y*speed,x*speed);
      walking ||= v.x!==previousX || v.y!==previousY;
      for (const door of v.doors) if (door.tick(dt,v)) moved = true;
      for (const app of v.appliances) if (app.tick(dt,v)) moved = true;
      if (v.blocked) break;
    }
    if (moved) campus.syncDoors();
    if (v.blocked) {
      stopGuide();
      notify(v.blockedBy?.isAppliance
        ? 'Step back to give the fridge door room to swing.'
        : 'Step back to give the door room to swing.');
      v.blocked = false;
      v.blockedBy = null;
    }
    display();
    campus.draw();
    // Requests made while completing the guide are covered by this draw.
    frame = 0;
    const swinging = moved && (
      v.doors.some(d => d.time!==d.goal) ||
      v.appliances.some(a => a.time!==a.goal)
    );
    if ((guide && !guide.paused) || swinging || walking || turn) request();
    else last = 0;
  }
  function resetStick() {
    forward = right = sprint = 0;
    stick.classList.remove('fast');
    joystick = null;
    stick.firstElementChild.style.transform = '';
  }
  function clearInputs() {
    keys.clear();
    drag = null;
    resetStick();
  }
  function pause() {
    clearInputs();
    if (guide) {
      guide.paused = true;
      guideButtons();
    }
    last = 0;
  }
  function look(dx,dy,sensitivity) {
    if (!dx && !dy) return;
    stopGuide();
    v.yaw -= dx*sensitivity;
    v.pitch = clamp(v.pitch-dy*sensitivity,-1.46,1.46);
    request();
  }
  canvas.addEventListener('pointerdown',e => {
    if (e.button || drag) return;
    stopGuide();
    if (mouseLook()) { open(focus); return; }
    canvas.setPointerCapture(e.pointerId);
    drag = { id:e.pointerId, x:e.clientX, y:e.clientY, moved:0 };
  });
  canvas.addEventListener('pointermove',e => {
    if (mouseLook() || drag?.id!==e.pointerId) return;
    const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
    drag.x=e.clientX; drag.y=e.clientY;
    drag.moved += Math.abs(dx)+Math.abs(dy);
    look(dx,dy,e.pointerType==='touch' ? .005 : .0035);
  });
  canvas.addEventListener('pointerup',e => {
    if (drag?.id!==e.pointerId) return;
    if (drag.moved<6) open(campus.pickDoor(e.clientX,e.clientY));
    drag = null;
  });
  canvas.addEventListener('lostpointercapture',() => { drag = null; });
  document.addEventListener('mousemove',e => {
    if (mouseLook()) look(e.movementX,e.movementY,.0022);
  });
  document.addEventListener('pointerlockchange',request);
  document.addEventListener('pointerlockerror',() => notify('Mouse look unavailable. Drag to look around.'));
  function steer(e) {
    if (joystick!==e.pointerId) return;
    const b = stick.getBoundingClientRect();
    const dx=e.clientX-b.left-b.width/2, dy=e.clientY-b.top-b.height/2;
    const length = Math.hypot(dx,dy);
    const radius = b.width/2;
    const distance = Math.max(radius*.64,length);
    sprint = clamp((length/radius-1)/.45,0,1);
    stick.classList.toggle('fast',sprint>0);
    right = dx/distance; forward = -dy/distance;
    stick.firstElementChild.style.transform = `translate(${right*radius*.58}px,${-forward*radius*.58}px)`;
    request();
  }
  stick.addEventListener('pointerdown',e => {
    if (joystick!==null) return;
    stopGuide();
    joystick = e.pointerId;
    stick.setPointerCapture(e.pointerId);
    steer(e);
  });
  stick.addEventListener('pointermove',steer);
  stick.addEventListener('lostpointercapture',resetStick);
  window.addEventListener('blur',pause);
  document.addEventListener('visibilitychange',() => document.hidden ? pause() : request());
  function resize() {
    resized = true;
    request();
  }
  function watchDensity() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change',() => {
      resize();
      watchDensity();
    },{once:true});
  }
  watchDensity();
  window.addEventListener('resize',resize);
  window.addEventListener('keydown',e => {
    if (el('tour').inert || e.metaKey || e.ctrlKey || e.altKey) return;
    if (plan.open || help.open) {
      if (plan.open && e.code==='KeyM') plan.close();
      if (help.open && e.key==='?') help.close();
      return;
    }
    if (e.code==='ShiftLeft' || e.code==='ShiftRight') {
      keys.add(e.code);
      return;
    }
    if (controls.has(e.code)) {
      e.preventDefault();
      if (e.repeat || keys.has(e.code)) return;
      stopGuide();
      keys.add(e.code);
      request();
      return;
    }
    if (e.repeat) return;
    if (e.code==='KeyM') show(plan);
    if (e.code==='KeyE') open(focus);
    if (e.code==='KeyR') jump(entrance);
    if (e.code==='KeyF') toggleScreen();
    if (e.code==='KeyL') {
      if (mouseLook()) document.exitPointerLock();
      else if (canvas.requestPointerLock) canvas.requestPointerLock()?.catch(()=>{});
      else notify('Drag to look around on this device.');
    }
    if (e.key==='?') show(help);
    if (e.key==='Escape') stopGuide();
    if (e.code==='Space' && guide && e.target.tagName!=='BUTTON') {
      e.preventDefault();
      playGuide();
    }
  });
  window.addEventListener('keyup',e => {
    if (keys.delete(e.code) && keys.size) request();
  });

  function position(node,x,y) {
    node.style.left = `${x/W*100}%`;
    node.style.top = `${(1-y/H)*100}%`;
  }
  function show(dialog) {
    if (mouseLook()) document.exitPointerLock();
    pause();
    if (dialog===plan) {
      const room = locationName(v.x,v.y);
      el('current').textContent = room;
      position(el('here'),v.x,v.y);
      el('here').style.setProperty('--bearing',`${90-v.yaw/rad}deg`);
      for (const pin of plan.querySelectorAll('[data-room]')) {
        pin.setAttribute('aria-current',String(pin.dataset.room===room));
      }
    }
    dialog.showModal();
  }
  for (const [name,x,y,pose,part] of places) {
    for (const container of ['pins','mobilePlaces']) {
      const button = document.createElement('button');
      button.textContent = container==='pins' ? name.replace(' facilities',' WC') : name;
      button.setAttribute('aria-label',name);
      button.dataset.room = name;
      if (part) {
        button.dataset.part = part;
        button.disabled = true;
        button.title = `Loading ${name}`;
      }
      if (name.length>12) button.className='compact';
      if (container==='pins') position(button,x,y);
      button.onclick = () => { plan.close(); jump(pose); };
      el(container).append(button);
    }
  }
  for (const dialog of [help,plan]) {
    dialog.addEventListener('click',e => {
      if (e.target.closest('.dismiss')) dialog.close();
      const box = dialog.getBoundingClientRect();
      if (e.target===dialog && (e.clientX<box.left || e.clientX>box.right ||
          e.clientY<box.top || e.clientY>box.bottom)) dialog.close();
    });
  }
  const full = el('fullscreen');
  full.hidden = !document.fullscreenEnabled;
  async function toggleScreen() {
    if (full.hidden) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { notify('Full screen is not available here.'); }
  }
  document.addEventListener('fullscreenchange',() => {
    const active = !!document.fullscreenElement;
    icon(full,active ? 'shrink' : 'expand');
    full.title = active ? 'Leave full screen' : 'Full screen (F)';
    full.setAttribute('aria-label',full.title);
  });
  full.onclick = toggleScreen;
  el('helpButton').onclick = () => show(help);
  el('planButton').onclick = () => show(plan);
  play.disabled = true;
  play.title = 'Loading Room 4';
  play.onclick = playGuide;
  el('stopButton').onclick = stopGuide;
  use.onclick = () => open(focus);
  jump(entrance);
  display();
  campus.draw();
  campus.stats.loadMs = Math.round(performance.now()-campus.started);
  if (review) window.walkReview = { ...campus, samples, jump, get guide() { return guide; } };
  return part => {
    for (const button of plan.querySelectorAll('[data-part]')) {
      if (button.dataset.part !== part) continue;
      button.disabled = false;
      button.removeAttribute('title');
    }
    if (part==='room4') {
      play.disabled = false;
      guideButtons();
    }
    request();
  };
}

function failed(error) {
  console.error(error);
  if (mouseLook()) document.exitPointerLock();
  for (const dialog of [plan,help]) if (dialog.open) dialog.close();
  el('tour').inert = true;
  document.body.classList.remove('ready');
  load.querySelector('progress').hidden = true;
  load.querySelector('p').textContent = 'The campus could not load. Check your connection and that WebGL 2 is enabled.';
  el('retry').hidden = false;
  el('retry').onclick = () => location.reload();
}

canvas.addEventListener('webglcontextlost',() => failed(Error('WebGL context lost')));
try {
  const campus = await loadCampus(canvas,f => { load.querySelector('progress').value=f; });
  el('planImage').querySelector('img').src = campus.plan;
  const redraw = visit(campus);
  el('tour').inert = false;
  load.querySelector('progress').value = 1;
  document.body.classList.add('ready');
  const retry = el('retryRooms');
  async function loadRooms() {
    retry.hidden = true;
    try {
      retry.hidden = (await campus.stream(redraw))===0;
    } catch (error) { failed(error); }
  }
  retry.onclick = loadRooms;
  await loadRooms();
} catch (error) { failed(error); }
