const NIGERIA = [[2.6, 4.2], [14.7, 13.9]];
const MAX_STOPS = 20;
const MODES = { auto: 'Car', motorcycle: 'Motorcycle', bicycle: 'Bicycle', pedestrian: 'Walking' };
const $ = (id) => document.getElementById(id);
const desktop = matchMedia('(min-width: 760px)');

const inputs = { from: $('from'), to: $('to') };
const points = { from: null, to: null }; // { lat, lon, me? }
const markers = {};
let stops = []; // { point, label, marker }, visited between "from" and "to"
let found = []; // markers for category results
let pin = null; // marker for the place being looked at
let mode = 'auto';
let routes = [];
let selected = 0;
let inDirections = false;
let pickTarget = null; // the field the next map tap fills
let request = 0; // Only the newest request may draw.
let navigating = false;

const map = new maplibregl.Map({
  container: 'map',
  style: '/martin/style/bright',
  bounds: NIGERIA,
  attributionControl: false,
  // The style carries PUBLIC_URL; load everything from whatever address this page is on.
  transformRequest: (url) => ({ url: url.replace(/^https?:\/\/[^/]+\/martin\//, location.origin + '/martin/') }),
});
map.addControl(new maplibregl.AttributionControl({ compact: false }));
map.addControl(new maplibregl.NavigationControl(), 'top-right');
map.addControl(new maplibregl.ScaleControl(), 'bottom-left');
const geolocate = new maplibregl.GeolocateControl({
  positionOptions: { enableHighAccuracy: true },
  trackUserLocation: true,
});
map.addControl(geolocate, 'bottom-right');
geolocate.on('error', () => toast(locationProblem()));

// 3D buildings, 3D terrain (AWS Terrarium, no key), and satellite toggle.
let threeD = false;
let terrainOn = false;
let satelliteOn = false;

function makeMapToggle(label, title, onToggle) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = label;
  btn.title = title;
  btn.setAttribute('aria-pressed', 'false');
  btn.style.width = 'auto';
  btn.style.padding = '0 6px';
  btn.style.fontSize = '11px';
  btn.addEventListener('click', () => onToggle(btn));
  return btn;
}

const button3d = makeMapToggle('3D', 'Toggle 3D buildings', async (btn) => {
  await ready;
  threeD = !threeD;
  btn.textContent = threeD ? '2D' : '3D';
  btn.setAttribute('aria-pressed', String(threeD));
  map.setLayoutProperty('buildings-3d', 'visibility', threeD ? 'visible' : 'none');
  // Buildings only exist in the tiles from close up.
  map.easeTo({ pitch: threeD ? 55 : (terrainOn ? 50 : 0), bearing: threeD ? map.getBearing() : 0,
    zoom: threeD ? Math.max(map.getZoom(), 15.5) : map.getZoom(), duration: 800 });
});

const buttonTerrain = makeMapToggle('Terr', 'Toggle 3D terrain & hillshade (AWS Terrarium)', async (btn) => {
  await ready;
  terrainOn = !terrainOn;
  btn.setAttribute('aria-pressed', String(terrainOn));
  map.setTerrain(terrainOn ? { source: 'terrain-dem', exaggeration: 1.4 } : null);
  map.setLayoutProperty('terrain-hillshade', 'visibility', terrainOn ? 'visible' : 'none');
  if (terrainOn && map.getPitch() < 20) map.easeTo({ pitch: 50, duration: 700 });
  if (!terrainOn && !threeD && map.getPitch() > 0) map.easeTo({ pitch: 0, duration: 700 });
});

const buttonSat = makeMapToggle('Sat', 'Toggle satellite imagery', async (btn) => {
  await ready;
  satelliteOn = !satelliteOn;
  btn.setAttribute('aria-pressed', String(satelliteOn));
  map.setLayoutProperty('satellite-layer', 'visibility', satelliteOn ? 'visible' : 'none');
});

map.addControl({
  onAdd() {
    const box = document.createElement('div');
    box.className = 'maplibregl-ctrl maplibregl-ctrl-group';
    box.append(button3d, buttonTerrain, buttonSat);
    return box;
  },
  onRemove() {},
}, 'bottom-right');

const empty = { type: 'FeatureCollection', features: [] };
const line = (coordinates, properties = {}) =>
  ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } });
const collection = (features) => ({ type: 'FeatureCollection', features });

// 'style.load', not 'load': routes must not wait for every map tile on a slow connection.
const ready = new Promise((resolve) => map.once('style.load', resolve));
ready.then(() => {
  const round = { 'line-cap': 'round', 'line-join': 'round' };
  // Under the labels, so street names stay readable.
  const firstLabel = map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;

  // Free, no-key AWS Open Data Terrarium elevation tiles for 3D terrain & hillshade.
  // Use a separate source for hillshade to avoid MapLibre's shared raster-dem warning.
  const terrariumSource = {
    type: 'raster-dem',
    tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
    encoding: 'terrarium',
    tileSize: 256,
    maxzoom: 15,
    attribution: 'Terrain © Mapzen / AWS Open Data',
  };
  map.addSource('terrain-dem', terrariumSource);
  map.addSource('terrain-hillshade-dem', terrariumSource);
  map.addLayer({ id: 'terrain-hillshade', type: 'hillshade', source: 'terrain-hillshade-dem',
    layout: { visibility: 'none' },
    paint: { 'hillshade-exaggeration': 0.55 } }, firstLabel);

  // Satellite imagery toggle (placed under street/place labels so names stay readable).
  map.addSource('satellite-imagery', {
    type: 'raster',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    tileSize: 256,
    maxzoom: 19,
    attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
  });
  map.addLayer({ id: 'satellite-layer', type: 'raster', source: 'satellite-imagery',
    layout: { visibility: 'none' } }, firstLabel);

  map.addLayer({ id: 'buildings-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building',
    minzoom: 14, layout: { visibility: 'none' },
    paint: { 'fill-extrusion-color': '#d9d0c9', 'fill-extrusion-opacity': 0.85,
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 5],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0] } }, firstLabel);
  for (const id of ['reach', 'routes', 'connectors']) map.addSource(id, { type: 'geojson', data: empty });
  map.addLayer({ id: 'reach', type: 'fill', source: 'reach',
    paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.25 } });
  // Alternatives first, so the chosen route is drawn on top.
  for (const [name, chosen, casing, colour] of [['other', false, '#7b93c4', '#bccbe9'], ['chosen', true, '#0b4fb3', '#1a73e8']]) {
    const filter = ['==', ['get', 'selected'], chosen];
    map.addLayer({ id: `${name}-casing`, type: 'line', source: 'routes', filter, layout: round,
      paint: { 'line-color': casing, 'line-width': 10 } });
    map.addLayer({ id: `${name}-line`, type: 'line', source: 'routes', filter, layout: round,
      paint: { 'line-color': colour, 'line-width': 6 } });
  }
  map.addLayer({ id: 'arrows', type: 'symbol', source: 'routes', filter: ['==', ['get', 'selected'], true],
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'text-field': '>', 'text-size': 15,
      'text-font': ['Noto Sans Bold'], 'text-keep-upright': false, 'text-allow-overlap': true },
    paint: { 'text-color': '#fff' } });
  // Dotted legs from a pin to the nearest road.
  map.addLayer({ id: 'connectors', type: 'line', source: 'connectors', layout: round,
    paint: { 'line-color': '#5f6368', 'line-width': 4, 'line-dasharray': [0, 2] } });
});

// Small helpers
function el(tag, text, onClick) {
  const node = document.createElement(tag);
  if (text) node.textContent = text; // Never innerHTML: place names come from public map data.
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

function group(tag, className, ...children) {
  const node = el(tag);
  node.className = className;
  node.append(...children);
  return node;
}

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500);
}

function show(...nodes) {
  $('content').replaceChildren(...nodes);
  $('sheet').hidden = nodes.length === 0;
  $('content').scrollTop = 0;
}

$('handle').addEventListener('click', () => $('sheet').classList.toggle('open'));
// Keep map controls above the sheet.
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--sheet-height', `${$('sheet').offsetHeight}px`);
}).observe($('sheet'));

// Fit the map to the part of the screen not covered by panels.
function fit(coordinates) {
  if (!coordinates.length) return;
  const bounds = new maplibregl.LngLatBounds();
  coordinates.forEach((c) => bounds.extend(c));
  requestAnimationFrame(() => map.fitBounds(bounds, { maxZoom: 16, padding: desktop.matches
    ? { top: 60, bottom: 60, left: 450, right: 60 }
    : { top: $('top').offsetHeight + 30, bottom: $('sheet').offsetHeight + 40, left: 30, right: 30 } }));
}

function flyTo(point) {
  map.flyTo({ center: [point.lon, point.lat], zoom: Math.max(map.getZoom(), 15),
    offset: desktop.matches ? [200, 0] : [0, -40] });
}

async function getJson(url, options) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || `Request failed (${response.status})`);
  return data;
}

const valhalla = (action, body) =>
  getJson(`/valhalla/${action}`, { method: 'POST', body: JSON.stringify(body) });

function describe(properties) {
  const street = [properties.housenumber, properties.street].filter(Boolean).join(' ');
  const parts = [properties.name, street, properties.district, properties.city, properties.state];
  const unique = [...new Set(parts.filter(Boolean))];
  return { title: unique[0] || 'Unnamed place', detail: unique.slice(1).join(', ') };
}

function toPlace(feature) {
  const [lon, lat] = feature.geometry.coordinates;
  return { point: { lat, lon }, ...describe(feature.properties) };
}

async function placeAt(point) {
  // The default 1 km radius finds nothing in sparsely mapped areas.
  const params = new URLSearchParams({ lat: point.lat, lon: point.lon, radius: 5, limit: 1, lang: 'en' });
  try {
    const { features } = await getJson(`/photon/reverse?${params}`);
    if (features.length) {
      const place = toPlace(features[0]);
      // A name from further off is only a neighbour, so say so.
      const metres = new maplibregl.LngLat(point.lon, point.lat)
        .distanceTo(new maplibregl.LngLat(place.point.lon, place.point.lat));
      return { ...place, point, title: metres > 150 ? `Near ${place.title}` : place.title };
    }
  } catch (error) {
    toast(error.message);
  }
  return { point, title: 'Dropped pin', detail: `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}` };
}

// Current location
function locationProblem() {
  return window.isSecureContext
    ? 'Could not get your location. Allow location access, or choose a start point.'
    : 'Your location only works over HTTPS (or on localhost).';
}

function currentLocation() {
  return new Promise((resolve, reject) => {
    if (!window.isSecureContext || !navigator.geolocation) return reject(new Error(locationProblem()));
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      const [[west, south], [east, north]] = NIGERIA;
      if (coords.longitude < west || coords.longitude > east || coords.latitude < south || coords.latitude > north) {
        return reject(new Error('Your location is outside Nigeria, the area this map covers.'));
      }
      resolve({ lat: coords.latitude, lon: coords.longitude, me: true });
    }, () => reject(new Error(locationProblem())), { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  });
}

async function useMyLocation(key) {
  const before = points[key];
  inputs[key].value = 'Locating…';
  try {
    const point = await currentLocation();
    choose(key, point, 'Your location');
  } catch (error) {
    inputs[key].value = before ? inputs[key].value.replace('Locating…', '') : '';
    toast(error.message);
  }
}

// Start, destination and stops
function setPoint(key, point, label) {
  points[key] = point;
  inputs[key].value = label || '';
  markers[key]?.remove();
  if (!point) return;
  let element;
  if (point.me) element = group('div', 'me-marker');
  else if (key === 'from') element = group('div', 'start-marker');
  markers[key] = new maplibregl.Marker(element ? { element, draggable: true } : { color: '#d93025', draggable: true })
    .setLngLat([point.lon, point.lat]).addTo(map);
  markers[key].on('dragend', async () => {
    const { lat, lng } = markers[key].getLngLat();
    const place = await placeAt({ lat, lon: lng });
    choose(key, place.point, place.title);
  });
}

function clearDrawings() {
  request++;
  routes = [];
  for (const id of ['routes', 'connectors', 'reach']) map.getSource(id)?.setData(empty);
}

function clearPin() {
  pin?.remove();
  pin = null;
}

function choose(key, point, label) {
  clearDrawings();
  clearPin();
  setPoint(key, point, label);
  pickTarget = null;
  refresh(point);
}

function refresh(latest) {
  if (points.from && points.to) return directions();
  if (latest) flyTo(latest);
  const missing = points.from ? 'destination' : 'start point';
  pickTarget = points.from ? 'to' : 'from';
  show(el('p', `Search for a ${missing}, or tap it on the map. The route appears once both are set.`));
}

async function openDirections({ to, from } = {}) {
  inDirections = true;
  clearDrawings();
  clearPin();
  clearResults();
  $('browse').hidden = true;
  $('directions').hidden = false;
  if (to) setPoint('to', to.point, to.title);
  if (from) setPoint('from', from.point, from.title);
  refresh(to?.point);
  if (points.from) return;
  // Like Google Maps, start from where you are unless told otherwise.
  const id = request;
  try {
    const point = await currentLocation();
    if (id === request && inDirections && !points.from) choose('from', point, 'Your location');
  } catch (error) {
    if (id === request && inDirections) toast(error.message);
  }
}

function closeDirections() {
  inDirections = false;
  pickTarget = null;
  clearDrawings();
  setPoint('from', null);
  setPoint('to', null);
  stops.forEach((stop) => stop.marker?.remove());
  stops = [];
  drawStops();
  inputs.from.value = inputs.to.value = $('stop').value = $('search').value = '';
  $('stop').parentElement.hidden = true;
  $('directions').hidden = true;
  $('browse').hidden = false;
  $('sheet').classList.remove('open');
  show();
}

$('go-directions').addEventListener('click', () => openDirections());
$('back').addEventListener('click', closeDirections);
$('swap').addEventListener('click', () => {
  const from = [points.from, inputs.from.value];
  const to = [points.to, inputs.to.value];
  clearDrawings();
  setPoint('from', ...to);
  setPoint('to', ...from);
  refresh();
});

function drawStops() {
  $('stops').hidden = stops.length === 0;
  $('stops').replaceChildren(...stops.map((stop, i) => {
    stop.marker?.remove();
    stop.marker = new maplibregl.Marker({ element: group('div', 'stop-marker', String(i + 1)) })
      .setLngLat([stop.point.lon, stop.point.lat]).addTo(map);
    const remove = el('button', '×', () => removeStop(stop));
    remove.setAttribute('aria-label', `Remove ${stop.label}`);
    return group('li', '', group('div', '', el('span', stop.label), remove));
  }));
}

function addStop(point, label) {
  if (stops.length >= MAX_STOPS) return toast(`A trip can have at most ${MAX_STOPS} stops.`);
  clearDrawings();
  clearPin();
  stops.push({ point, label });
  drawStops();
  pickTarget = null;
  $('stop').value = '';
  $('stop').parentElement.hidden = true;
  refresh();
}

function removeStop(stop) {
  stop.marker?.remove();
  stops = stops.filter((other) => other !== stop);
  clearDrawings();
  drawStops();
  refresh();
}

$('add-stop').addEventListener('click', () => {
  $('stop').parentElement.hidden = false;
  $('stop').focus();
});

// Offline Plus Code helper + GRID3/geoBoundaries admin lookup.
function formatPlusCode(point) {
  return window.PlusCode ? window.PlusCode.encode(point.lat, point.lon, 10) : '';
}

function makePlusCodeButton(point) {
  const code = formatPlusCode(point);
  if (!code) return null;
  const btn = el('button', `⊕ ${code} · Copy`, async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast(`Copied Plus Code: ${code}`);
    } catch {
      toast(`Plus Code: ${code}`);
    }
  });
  btn.className = 'code-pill';
  btn.title = 'Copy offline Plus Code for this location';
  return btn;
}

function attachAdminBadge(container, point) {
  const params = new URLSearchParams({ lat: point.lat.toFixed(5), lon: point.lon.toFixed(5) });
  getJson(`/geo/reverse?${params}`).then((data) => {
    const a = data?.admin || {};
    const parts = [a.ward, a.lga, a.state].filter(Boolean);
    if (!parts.length || !container.isConnected) return;
    const badge = el('span', parts.join(' · '));
    badge.className = 'admin-pill';
    badge.title = 'Administrative area (GRID3 / geoBoundaries)';
    container.append(badge);
  }).catch(() => {});
}

// Place card
function showPlace(place) {
  const { point, title, detail } = place;
  clearPin();
  pin = new maplibregl.Marker({ color: '#d93025' }).setLngLat([point.lon, point.lat]).addTo(map);
  const buttons = [];
  if (inDirections) {
    buttons.push(
      el('button', 'Start here', () => choose('from', point, title)),
      el('button', 'Go here', () => choose('to', point, title)),
      el('button', 'Add stop', () => addStop(point, title)));
    buttons[1].className = 'primary';
  } else {
    buttons.push(
      el('button', 'Directions', () => openDirections({ to: place })),
      el('button', 'Start here', () => openDirections({ from: place })),
      el('button', 'Reachable in 30 min', () => reach(place)));
    buttons[0].className = 'primary';
  }
  const metaRow = group('div', 'meta-row');
  const plusBtn = makePlusCodeButton(point);
  if (plusBtn) metaRow.append(plusBtn);
  show(el('h2', title), el('p', detail), metaRow, group('div', 'actions', ...buttons),
    el('p', `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`));
  attachAdminBadge(metaRow, point);
}

map.on('click', async (event) => {
  if (navigating) return;
  const layers = ['other-line', 'other-casing'].filter((id) => map.getLayer(id));
  const alternative = layers.length && map.queryRenderedFeatures(
    [[event.point.x - 8, event.point.y - 8], [event.point.x + 8, event.point.y + 8]], { layers })[0];
  if (alternative) return selectRoute(alternative.properties.index);

  const point = { lat: event.lngLat.lat, lon: event.lngLat.lng };
  const target = pickTarget;
  const id = ++request;
  const place = await placeAt(point);
  if (id !== request) return;
  if (target === 'stop') addStop(point, place.title);
  else if (target) choose(target, point, place.title);
  else showPlace(place);
});

// Search with autocomplete
function autocomplete(input, { onPick, onEdit, specials = () => [] }) {
  const list = input.nextElementSibling;
  let timer;
  let latest = 0;
  let pending = Promise.resolve();
  const close = () => { list.hidden = true; clearTimeout(timer); latest++; };

  const item = (title, detail, action, className = '') => {
    const button = el('button', title, () => { close(); input.blur(); action(); });
    if (detail) button.append(el('small', detail));
    return group('li', className, button);
  };
  const specialItems = () => specials().map((s) => item(s.title, '', s.action, 'special'));
  const showList = (items) => { list.replaceChildren(...items); list.hidden = items.length === 0; };

  async function search(id) {
    const center = map.getCenter();
    const params = new URLSearchParams({ q: input.value.trim(), limit: 6, lang: 'en',
      lat: center.lat, lon: center.lng, zoom: Math.round(map.getZoom()) });
    let items;
    let first;
    try {
      const { features } = await getJson(`/photon/api?${params}`);
      const places = features.map(toPlace);
      first = places[0];
      items = places.map((p) => item(p.title, p.detail, () => onPick(p)));
      if (!items.length) items = [group('li', 'note', 'No results')];
    } catch (error) {
      items = [group('li', 'note', error.message)];
    }
    if (id !== latest) return null;
    showList([...specialItems(), ...items]);
    return first;
  }

  input.addEventListener('focus', () => {
    input.select();
    showList(specialItems());
  });
  input.addEventListener('input', () => {
    close();
    onEdit?.();
    showList(specialItems());
    if (input.value.trim().length < 2) return;
    const id = latest;
    timer = setTimeout(() => { pending = search(id); }, 250);
  });
  input.addEventListener('keydown', async (event) => {
    if (event.key === 'Escape') close();
    if (event.key !== 'Enter' || input.value.trim().length < 2) return;
    // Enter takes the best match, so typing a name is enough.
    event.preventDefault();
    clearTimeout(timer);
    pending = search(++latest);
    const first = await pending;
    if (first) { close(); input.blur(); onPick(first); }
  });
  // Keep the list open while it is being clicked.
  list.addEventListener('mousedown', (event) => event.preventDefault());
  input.addEventListener('blur', () => { list.hidden = true; clearTimeout(timer); });
}

autocomplete($('search'), {
  onPick: (place) => { clearDrawings(); clearResults(); showPlace(place); flyTo(place.point); },
});

for (const key of ['from', 'to']) {
  autocomplete(inputs[key], {
    onPick: (place) => choose(key, place.point, place.title),
    onEdit: () => {
      // Editing the text invalidates the chosen point.
      if (!points[key]) return;
      const text = inputs[key].value;
      clearDrawings();
      setPoint(key, null, text);
      show();
    },
    specials: () => [
      { title: 'Your location', action: () => useMyLocation(key) },
      { title: 'Choose on map', action: () => { pickTarget = key; toast('Tap the map to choose this point.'); } },
    ],
  });
}
for (const key of ['from', 'to']) inputs[key].addEventListener('focus', () => { pickTarget = key; });

autocomplete($('stop'), {
  onPick: (place) => addStop(place.point, place.title),
  specials: () => [{ title: 'Choose on map', action: () => toast('Tap the map to add the stop.') }],
});
$('stop').addEventListener('focus', () => { pickTarget = 'stop'; });

// Category chips search the area on screen.
function clearResults() {
  found.forEach((marker) => marker.remove());
  found = [];
  document.querySelectorAll('#chips button').forEach((b) => b.removeAttribute('aria-pressed'));
}

document.querySelectorAll('#chips button').forEach((chip) => chip.addEventListener('click', async () => {
  const active = chip.getAttribute('aria-pressed') === 'true';
  clearDrawings();
  clearPin();
  clearResults();
  if (active) return show();
  chip.setAttribute('aria-pressed', 'true');
  const id = request;
  const center = map.getCenter();
  const params = new URLSearchParams({ include: `osm.${chip.dataset.category}`, limit: 30, lang: 'en',
    lat: center.lat, lon: center.lng, bbox: map.getBounds().toArray().flat().join(',') });
  try {
    const places = (await getJson(`/photon/api?${params}`)).features.map(toPlace);
    if (id !== request) return;
    found = places.map((place) => {
      const marker = new maplibregl.Marker({ color: '#1a73e8', scale: 0.7 })
        .setLngLat([place.point.lon, place.point.lat]).addTo(map);
      marker.getElement().addEventListener('click', (event) => { event.stopPropagation(); showPlace(place); });
      return marker;
    });
    const items = places.map((place) => {
      const button = el('button', place.title, () => { showPlace(place); flyTo(place.point); });
      button.append(el('small', place.detail));
      return group('li', '', button);
    });
    show(el('h2', chip.textContent),
      el('p', places.length ? 'In the area on screen' : 'None mapped in this area. Move or zoom out and try again.'),
      group('ul', 'list', ...items));
  } catch (error) {
    if (id === request) show(el('p', error.message));
  }
}));

// Directions
function decodePolyline6(encoded) {
  const coordinates = [];
  let index = 0, lat = 0, lon = 0;
  const next = () => {
    let shift = 0, result = 0, byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lon += next();
    coordinates.push([lon / 1e6, lat / 1e6]);
  }
  return coordinates;
}

function duration(seconds) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const distance = (km) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);

// VROOM picks the order; the start and destination stay fixed.
async function orderStops() {
  const at = (p) => [p.lon, p.lat];
  const result = await getJson('/optimize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      vehicles: [{ id: 1, profile: mode, start: at(points.from), end: at(points.to) }],
      jobs: stops.map((stop, i) => ({ id: i, location: at(stop.point) })),
    }),
  });
  if (result.unassigned.length) throw new Error('Some stops cannot be reached.');
  return result.routes[0].steps.filter((step) => step.type === 'job').map((step) => stops[step.id]);
}

async function directions() {
  clearDrawings();
  const id = request;
  pickTarget = null;
  show(el('p', stops.length ? 'Planning the best order…' : 'Finding routes…'));
  try {
    await ready;
    if (stops.length) {
      const ordered = await orderStops();
      if (id !== request) return;
      stops = ordered;
      drawStops();
    }
    const through = [points.from, ...stops.map((stop) => stop.point), points.to];
    const data = await valhalla('route', {
      locations: through.map(({ lat, lon }) => ({ lat, lon })),
      costing: mode, alternates: stops.length ? 0 : 2, units: 'kilometers', language: 'en-US',
    });
    if (id !== request) return;
    routes = [data.trip, ...(data.alternates || []).map((a) => a.trip)].map(toRoute);
    selectRoute(0);
    fit([...routes.flatMap((route) => route.coordinates), ...through.map((p) => [p.lon, p.lat])]);
  } catch (error) {
    if (id === request) show(el('h2', 'No route found'), el('p', error.message));
  }
}

// Join the legs, keeping each instruction's position on the joined line.
function toRoute(trip) {
  const coordinates = [];
  const maneuvers = [];
  const legEnds = [];
  for (const leg of trip.legs) {
    const offset = coordinates.length;
    coordinates.push(...decodePolyline6(leg.shape));
    maneuvers.push(...leg.maneuvers.map((m) => ({ ...m, begin_shape_index: m.begin_shape_index + offset })));
    legEnds.push(coordinates.length - 1);
  }
  return { ...trip.summary, coordinates, maneuvers, legEnds };
}

// Valhalla maneuver types
function arrow(type) {
  if ([4, 5, 6].includes(type)) return '◉';
  if ([26, 27].includes(type)) return '↻';
  if ([12, 13].includes(type)) return '↶';
  if ([9, 18, 20, 23].includes(type)) return '↗';
  if ([10, 11].includes(type)) return '→';
  if ([16, 19, 21, 24].includes(type)) return '↖';
  if ([14, 15].includes(type)) return '←';
  return '↑';
}

function selectRoute(index) {
  selected = index;
  map.getSource('routes').setData(collection(routes.map((route, i) =>
    line(route.coordinates, { selected: i === selected, index: i }))));
  const route = routes[selected];
  const ends = [
    [points.from, route.coordinates[0]],
    [points.to, route.coordinates[route.coordinates.length - 1]],
  ];
  map.getSource('connectors').setData(collection(ends.map(([p, road]) => line([[p.lon, p.lat], road]))));

  const arrival = new Date(Date.now() + route.time * 1000)
    .toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const title = el('h2', duration(route.time));
  title.className = 'eta';
  title.append(el('span', ` (${distance(route.length)})`));
  const start = el('button', '▲ Start', startNavigation);
  start.className = 'primary';
  const nodes = [title, el('p', `${MODES[mode]} · arrive about ${arrival} · no traffic data`),
    group('div', 'actions', start)];
  if (stops.length) {
    nodes.push(el('p', `Best order: ${[inputs.from.value, ...stops.map((s) => s.label), inputs.to.value].join(' → ')}`));
  }
  if (routes.length > 1) {
    nodes.push(group('div', 'actions options', ...routes.map((r, i) => {
      const button = el('button', `${duration(r.time)} · ${distance(r.length)}`, () => selectRoute(i));
      button.setAttribute('aria-pressed', i === selected);
      return button;
    })));
  }
  nodes.push(group('ol', 'list turns', ...route.maneuvers.map((m) => {
    const text = el('div', m.instruction);
    if (m.length) text.append(el('small', distance(m.length)));
    return group('li', '', el('b', arrow(m.type)), text);
  })));
  show(...nodes);
}

// Isochrones
async function reach(place) {
  clearDrawings();
  const id = request;
  show(el('p', 'Working out the reachable area…'));
  try {
    await ready;
    const contours = [{ time: 10, color: '0e9f6e' }, { time: 20, color: 'e3a008' }, { time: 30, color: 'e02424' }];
    const data = await valhalla('isochrone',
      { locations: [place.point], costing: mode, contours, polygons: true });
    if (id !== request) return;
    map.getSource('reach').setData(data);
    show(el('h2', `Reachable from ${place.title}`),
      el('p', `${MODES[mode]}: green 10 min, yellow 20 min, red 30 min. No traffic data.`),
      group('div', 'actions', el('button', 'Back to place', () => { clearDrawings(); showPlace(place); })));
    fit(data.features.flatMap((f) => f.geometry.coordinates.flat(f.geometry.type === 'Polygon' ? 1 : 2)));
  } catch (error) {
    if (id === request) show(el('h2', 'Could not work out the area'), el('p', error.message));
  }
}

document.querySelectorAll('[data-mode]').forEach((button) => button.addEventListener('click', () => {
  mode = button.dataset.mode;
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b === button));
  if (points.from && points.to) directions();
}));
