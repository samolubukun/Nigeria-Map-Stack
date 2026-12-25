// Live navigation. Uses the helpers and state from app.js.
let nav = null;

const metresBetween = (a, b) => new maplibregl.LngLat(...a).distanceTo(new maplibregl.LngLat(...b));

// Distance along the route up to each of its points.
function measure(coordinates) {
  const along = [0];
  for (let i = 1; i < coordinates.length; i++) {
    along.push(along[i - 1] + metresBetween(coordinates[i - 1], coordinates[i]));
  }
  return along;
}

// Closest point of segment a-b to p. Flat-earth maths is fine over one road segment.
function project(p, a, b) {
  const scale = Math.cos((p[1] * Math.PI) / 180);
  const dx = (b[0] - a[0]) * scale, dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, (((p[0] - a[0]) * scale) * dx + (p[1] - a[1]) * dy) / length)) : 0;
  const point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return { point, t, off: metresBetween(p, point) };
}

// Look just ahead first, so a route that crosses itself does not make the position jump.
function locate(position) {
  const { coordinates } = nav.route;
  const search = (first, last) => {
    let best = null;
    for (let i = first; i < last; i++) {
      const hit = project(position, coordinates[i], coordinates[i + 1]);
      if (!best || hit.off < best.off) best = { ...hit, index: i };
    }
    return best;
  };
  const end = coordinates.length - 1;
  const near = search(Math.max(0, nav.index - 2), Math.min(end, nav.index + 60));
  return near && near.off < 40 ? near : search(0, end);
}

function bearing(a, b) {
  const scale = Math.cos((a[1] * Math.PI) / 180);
  return (Math.atan2((b[0] - a[0]) * scale, b[1] - a[1]) * 180) / Math.PI;
}

const spokenDistance = (metres) => (metres >= 1000
  ? `${(metres / 1000).toFixed(1)} kilometres`
  : `${Math.max(10, Math.round(metres / 10) * 10)} metres`);

function say(text) {
  if (!nav || nav.muted || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

function setRoute(route) {
  nav.route = route;
  nav.along = measure(route.coordinates);
  nav.index = 0;
  nav.offCount = 0;
  nav.announced = new Set();
  map.getSource('routes').setData(collection([line(route.coordinates, { selected: true, index: 0 })]));
  map.getSource('connectors').setData(empty);
}

async function reroute(position, heading) {
  if (nav.rerouting || Date.now() - nav.reroutedAt < 8000) return;
  const session = nav;
  nav.rerouting = true;
  nav.reroutedAt = Date.now();
  $('nav-text').textContent = 'Finding a new route…';
  $('nav-distance').textContent = '';
  const from = { lat: position[1], lon: position[0] };
  if (Number.isFinite(heading)) from.heading = Math.round(heading);
  const remaining = stops.slice(session.visited);
  try {
    const data = await valhalla('route', {
      locations: [from, ...[...remaining.map((s) => s.point), points.to].map(({ lat, lon }) => ({ lat, lon }))],
      costing: mode, units: 'kilometers', language: 'en-US',
    });
    if (nav !== session) return;
    nav.legOffset = nav.visited;
    setRoute(toRoute(data.trip));
    say('Route updated.');
    // Show the new instructions now: a stationary phone may not send another fix soon.
    session.rerouting = false;
    if (session.last) update(session.last);
  } catch (error) {
    if (nav === session) toast(`Could not reroute: ${error.message}`);
  } finally {
    session.rerouting = false;
  }
}

function arrive() {
  $('nav-arrow').textContent = '◉';
  $('nav-distance').textContent = '';
  $('nav-text').textContent = 'You have arrived';
  $('nav-remaining').textContent = inputs.to.value;
  $('nav-arrival').textContent = '';
  say('You have arrived.');
  stopWatching();
}

function update(fix) {
  if (!nav) return;
  const { coords } = fix;
  nav.last = fix;
  if (coords.accuracy > 100) {
    $('nav-remaining').textContent = 'Waiting for a better GPS signal…';
    return;
  }
  const position = [coords.longitude, coords.latitude];
  const hit = locate(position);
  const off = hit.off > Math.max(50, coords.accuracy);
  nav.offCount = off ? nav.offCount + 1 : 0;
  nav.index = off ? nav.index : hit.index;
  nav.joined ||= !off;

  const shown = off ? position : hit.point;
  nav.marker.setLngLat(shown).addTo(map);
  const { coordinates, maneuvers, legEnds } = nav.route;
  nav.heading = bearing(coordinates[hit.index], coordinates[hit.index + 1]);
  if (nav.follow) recentre();
  if (off && (!nav.joined || nav.offCount >= 3)) return reroute(position, coords.heading);
  if (off || nav.rerouting) return;

  const travelled = nav.along[hit.index] + metresBetween(coordinates[hit.index], hit.point);
  const total = nav.along[nav.along.length - 1];
  const destination = [points.to.lon, points.to.lat];
  if (total - travelled < 30 || metresBetween(position, destination) < 30) {
    if (nav.legOffset + legEnds.length - 1 >= stops.length) return arrive();
  }
  nav.visited = nav.legOffset + legEnds.slice(0, -1).filter((i) => nav.along[i] <= travelled + 30).length;

  let next = maneuvers.findIndex((m) => nav.along[m.begin_shape_index] > travelled + 5);
  if (next < 0) next = maneuvers.length - 1;
  const maneuver = maneuvers[next];
  const ahead = Math.max(0, nav.along[maneuver.begin_shape_index] - travelled);
  $('nav-arrow').textContent = arrow(maneuver.type);
  $('nav-distance').textContent = distance(ahead / 1000);
  $('nav-text').textContent = maneuver.instruction;

  // Announce each turn once from further off, and again just before it.
  const stage = ahead < 50 ? 'now' : ahead < 350 ? 'soon' : null;
  if (stage && !nav.announced.has(`${next}${stage}`)) {
    nav.announced.add(`${next}${stage}`);
    say(stage === 'now' ? maneuver.instruction : `In ${spokenDistance(ahead)}, ${maneuver.instruction}`);
  }

  // Time left: the rest of the current step, pro rata, then every step after it.
  const current = maneuvers[Math.max(0, next - 1)];
  const length = nav.along[maneuver.begin_shape_index] - nav.along[current.begin_shape_index];
  const seconds = (length > 0 ? current.time * Math.min(1, ahead / length) : 0)
    + maneuvers.slice(next).reduce((sum, m) => sum + m.time, 0);
  $('nav-remaining').textContent = `${duration(seconds)} · ${distance((total - travelled) / 1000)}`;
  $('nav-arrival').textContent = `Arrive about ${new Date(Date.now() + seconds * 1000)
    .toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function recentre() {
  const position = nav.marker.getLngLat();
  if (!position) return;
  nav.follow = true;
  $('nav-recentre').hidden = true;
  map.easeTo({ center: position, bearing: nav.heading || 0, pitch: 50, zoom: 17,
    offset: [0, innerHeight * 0.18], duration: 800 });
}

const keepAwake = () => navigator.wakeLock?.request('screen')
  .then((lock) => { if (nav) nav.lock = lock; else lock.release(); })
  .catch(() => {}); // Not critical: the screen just dims as usual.

function stopWatching() {
  if (!nav) return;
  navigator.geolocation.clearWatch(nav.watch);
  nav.lock?.release();
}

function startNavigation() {
  if (!window.isSecureContext || !navigator.geolocation) return toast(locationProblem());
  const marker = new maplibregl.Marker({ element: group('div', 'me-marker') });
  const hidden = [markers.from].filter(Boolean);
  hidden.forEach((m) => m.remove());
  markers.to?.setDraggable(false);
  clearPin();
  nav = { marker, hidden, follow: true, muted: false, visited: 0, legOffset: 0, reroutedAt: 0 };
  navigating = true;
  setRoute(routes[selected]);
  document.body.classList.add('navigating');
  $('nav').hidden = false;
  $('nav-arrow').textContent = '↑';
  $('nav-distance').textContent = '';
  $('nav-text').textContent = 'Waiting for your location…';
  $('nav-remaining').textContent = '';
  $('nav-arrival').textContent = '';
  $('nav-mute').textContent = 'Mute';
  say('Starting navigation.');
  keepAwake();
  nav.watch = navigator.geolocation.watchPosition(update, () => toast(locationProblem()),
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}

function endNavigation() {
  stopWatching();
  window.speechSynthesis?.cancel();
  nav.marker.remove();
  nav.hidden.forEach((m) => m.addTo(map));
  markers.to?.setDraggable(true);
  nav = null;
  navigating = false;
  document.body.classList.remove('navigating');
  $('nav').hidden = true;
  $('nav-recentre').hidden = true;
  map.easeTo({ pitch: threeD ? 55 : 0, bearing: 0, offset: [0, 0], duration: 0 });
  selectRoute(selected);
  fit(routes[selected].coordinates);
}

$('nav-exit').addEventListener('click', endNavigation);
$('nav-recentre').addEventListener('click', recentre);
$('nav-mute').addEventListener('click', () => {
  nav.muted = !nav.muted;
  $('nav-mute').textContent = nav.muted ? 'Unmute' : 'Mute';
  if (nav.muted) window.speechSynthesis?.cancel();
});
// Dragging the map stops the camera following until "Re-centre".
map.on('dragstart', () => {
  if (!nav) return;
  nav.follow = false;
  $('nav-recentre').hidden = false;
});
document.addEventListener('visibilitychange', () => { if (nav && !document.hidden) keepAwake(); });
