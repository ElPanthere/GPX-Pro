// GPX Pro – V2 with Drag&Drop, Autosave, Undo/Redo, Dark mode, Elevation batching
const map = L.map('map', {center: [42.9, -0.15], zoom: 12, preferCanvas: true});
const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution:'© OpenStreetMap'}).addTo(map);
const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {maxZoom:17, attribution:'© OpenTopoMap'});
L.control.layers({'OSM':osm,'OpenTopoMap':topo},{},{position:'topleft'}).addTo(map);

// Feature groups
const tracks = L.featureGroup().addTo(map);
const wpts   = L.featureGroup().addTo(map);

// Draw tools
const drawer = new L.Draw.Polyline(map, {shapeOptions:{weight:3}});
const markerDrawer = new L.Draw.Marker(map, {});
const editControl = new L.EditToolbar.Edit(map, { featureGroup: L.featureGroup([tracks,wpts])});
const delControl  = new L.EditToolbar.Delete(map, { featureGroup: L.featureGroup([tracks,wpts])});

// Elevation control
const elevCtl = L.control.elevation({ theme:"lime-theme", detached:true, elevationDiv:"#elev", autohide:false, collapsed:false, ruler:true, followMarker:false}).addTo(map);

// UI refs
const $ = sel=>document.querySelector(sel);
const menuBtn = $('#menuBtn'), panel=$('#panel'), importBtn=$('#importBtn'), fileIn=$('#gpxFile');
const exportGPX=$('#exportGPX'), exportKML=$('#exportKML'), exportPDF=$('#exportPDF');
const ignKeyIn=$('#ignKey'), orsKeyIn=$('#orsKey'), snapToggle=$('#snapToggle'), useIgnBtn=$('#useIgn');
const drawLineBtn=$('#drawLine'), addWPBtn=$('#addWP'), editBtn=$('#editBtn'), delBtn=$('#delBtn');
const elevBtn=$('#elevBtn'), splitBtn=$('#splitBtn'), stageKmIn=$('#stageKm');
const distanceEl=$('#distance'), wpsEl=$('#wps'), ascentEl=$('#ascent'), descentEl=$('#descent'), etaEl=$('#eta'), stagesEl=$('#stages');
const layersList=$('#layersList');
const undoBtn=$('#undoBtn'), redoBtn=$('#redoBtn'), themeBtn=$('#themeBtn');
const saveBtn=$('#saveBtn'), clearSave=$('#clearSave');
const mapNode = $('#map'), dropHint=$('#dropHint');

let segmentCounter=1, waypointCounter=1;

// State history for undo/redo
const history = { past:[], future:[] };
const HISTORY_LIMIT = 50;
function snapshot(){
  const state = JSON.stringify(collectGeoJSON());
  history.past.push(state);
  if (history.past.length>HISTORY_LIMIT) history.past.shift();
  history.future.length = 0;
  autosave();
}
function restoreFrom(state){
  clearAll();
  const fc = JSON.parse(state);
  addGeoJSONToLayers(fc);
  updateStats();
}
function undo(){
  if (history.past.length<2) return;
  const current = history.past.pop(); // discard current
  history.future.push(current);
  const prev = history.past[history.past.length-1];
  restoreFrom(prev);
}
function redo(){
  if (!history.future.length) return;
  const next = history.future.pop();
  history.past.push(next);
  restoreFrom(next);
}

// Theme
function applyTheme(theme){
  const root = document.documentElement;
  if (theme==='dark') root.classList.add('dark'); else root.classList.remove('dark');
  localStorage.setItem('gpxpro_theme', theme);
}
themeBtn.addEventListener('click', ()=>{
  const cur = document.documentElement.classList.contains('dark')?'dark':'light';
  applyTheme(cur==='dark'?'light':'dark');
});

// Panel and controls
menuBtn.addEventListener('click', ()=> panel.classList.toggle('open'));
importBtn.addEventListener('click', ()=> fileIn.click());
fileIn.addEventListener('change', onImportGpx);
drawLineBtn.addEventListener('click', ()=> drawer.enable());
addWPBtn.addEventListener('click', ()=> markerDrawer.enable());
$('#fabDraw').addEventListener('click', ()=> drawer.enable());
$('#fabWP').addEventListener('click', ()=> markerDrawer.enable());
editBtn.addEventListener('click', ()=> editControl.enable());
$('#fabEdit').addEventListener('click', ()=> editControl.enable());
delBtn.addEventListener('click', ()=> delControl.enable());
elevBtn.addEventListener('click', computeElevationForAll);
splitBtn.addEventListener('click', ()=> splitIntoStages(parseFloat(stageKmIn.value||'20')));
useIgnBtn.addEventListener('click', activateIGN);
exportGPX.addEventListener('click', saveAsGPX);
exportKML.addEventListener('click', saveAsKML);
exportPDF.addEventListener('click', exportAsPDF);
undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);

// Drag & drop GPX
['dragenter','dragover'].forEach(evt=> mapNode.addEventListener(evt, e=>{ e.preventDefault(); mapNode.classList.add('dragover'); }));
['dragleave','drop'].forEach(evt=> mapNode.addEventListener(evt, e=>{ e.preventDefault(); mapNode.classList.remove('dragover'); }));
mapNode.addEventListener('drop', e=>{
  const file = e.dataTransfer.files[0];
  if (file && /\.gpx$/i.test(file.name)) importGPXFile(file);
});

// Draw events
map.on(L.Draw.Event.CREATED, async (e) => {
  if (e.layerType === 'polyline') {
    let layer = e.layer;
    if (snapToggle.checked && orsKeyIn.value) {
      const snapped = await routeWithORS(layer.getLatLngs(), orsKeyIn.value);
      if (snapped) layer = L.polyline(snapped, {weight:3});
    }
    layer.feature = {type:'Feature', properties:{name:`Trace ${segmentCounter}`}};
    tracks.addLayer(layer); segmentCounter++;
  } else if (e.layerType === 'marker') {
    const m = e.layer;
    m.feature = {type:'Feature', properties:{name:`WP ${waypointCounter}`}};
    wpts.addLayer(m); waypointCounter++;
  }
  updateStats(); snapshot();
});
map.on('draw:edited', ()=>{ updateStats(); snapshot(); });
map.on('draw:deleted', ()=>{ updateStats(); snapshot(); });

// Stats + layers rendering
function collectGeoJSON(){
  const feats = [];
  tracks.eachLayer(l=>{
    const gj = l.toGeoJSON();
    gj.properties = gj.properties || {};
    gj.properties.name = l.feature?.properties?.name || 'Trace';
    feats.push(gj);
  });
  wpts.eachLayer(l=>{
    const gj = l.toGeoJSON();
    gj.properties = gj.properties || {};
    gj.properties.name = l.feature?.properties?.name || 'WP';
    feats.push(gj);
  });
  return {type:'FeatureCollection', features:feats};
}
function clearAll(){ tracks.clearLayers(); wpts.clearLayers(); }
function addGeoJSONToLayers(fc){
  fc.features.forEach(f=>{
    if (f.geometry.type==='LineString'){
      const latlngs = f.geometry.coordinates.map(c=>[c[1],c[0]]);
      const l = L.polyline(latlngs, {weight:3});
      l.feature = {type:'Feature', properties:{name: f.properties?.name || `Trace ${segmentCounter}`}};
      tracks.addLayer(l);
      segmentCounter++;
    } else if (f.geometry.type==='Point'){
      const l = L.marker([f.geometry.coordinates[1], f.geometry.coordinates[0]]);
      l.feature = {type:'Feature', properties:{name: f.properties?.name || `WP ${waypointCounter}`}};
      wpts.addLayer(l);
      waypointCounter++;
    }
  });
}

function updateStats(){
  const fc = collectGeoJSON();
  let dist = 0, wcount = 0;
  fc.features.forEach(f=>{
    if (f.geometry.type==='LineString') dist += turf.length(f, {units:'kilometers'});
    if (f.geometry.type==='Point') wcount++;
  });
  const hours = dist/4.0;
  const whole = Math.floor(hours); const mins = Math.round((hours-whole)*60);
  distanceEl.textContent = dist.toFixed(2);
  wpsEl.textContent = wcount;
  etaEl.textContent = `${whole}h${String(mins).padStart(2,'0')}`;
  renderLayers();
}

function renderLayers(){
  layersList.innerHTML = '';
  let i=1;
  tracks.eachLayer(l=>{
    const name = l.feature?.properties?.name || `Trace ${i}`;
    const item = document.createElement('div');
    item.className = 'row';
    const span = document.createElement('span'); span.textContent = `🛣️ ${name}`; span.style.flex='1';
    const fly = document.createElement('button'); fly.textContent='Voir'; fly.onclick=()=> map.fitBounds(l.getBounds(), {padding:[20,20]});
    const ren = document.createElement('button'); ren.textContent='Renommer'; ren.onclick=()=>{ const nn=prompt('Nom de la trace', name); if(nn){ l.feature=l.feature||{type:'Feature',properties:{}}; l.feature.properties.name=nn; renderLayers(); snapshot(); } };
    const del = document.createElement('button'); del.textContent='Supprimer'; del.onclick=()=>{ tracks.removeLayer(l); updateStats(); snapshot(); };
    item.append(span, fly, ren, del); layersList.appendChild(item); i++;
  });
  let j=1;
  wpts.eachLayer(l=>{
    const name = l.feature?.properties?.name || `WP ${j}`;
    const item = document.createElement('div'); item.className='row';
    const span = document.createElement('span'); span.textContent = `📍 ${name}`; span.style.flex='1';
    const fly = document.createElement('button'); fly.textContent='Voir'; fly.onclick=()=> map.setView(l.getLatLng(), 15);
    const ren = document.createElement('button'); ren.textContent='Renommer'; ren.onclick=()=>{ const nn=prompt('Nom du waypoint', name); if(nn){ l.feature=l.feature||{type:'Feature',properties:{}}; l.feature.properties.name=nn; renderLayers(); snapshot(); } };
    const del = document.createElement('button'); del.textContent='Supprimer'; del.onclick=()=>{ wpts.removeLayer(l); updateStats(); snapshot(); };
    item.append(span, fly, ren, del); layersList.appendChild(item); j++;
  });
}

// GPX import
async function onImportGpx(e){ const f = e.target.files[0]; if(f) importGPXFile(f); }
function importGPXFile(file){
  const url = URL.createObjectURL(file);
  const g = new L.GPX(url, {async: true, polyline_options:{color:'#d00', weight:3, opacity:.8}});
  g.on('loaded', ev=> map.fitBounds(ev.target.getBounds(), {padding:[20,20]}));
  g.on('addline', ev=>{
    const poly = L.polyline(ev.line.getLatLngs(), {weight:3});
    poly.feature = {type:'Feature', properties:{name:file.name.replace(/\.gpx$/i,'')}};
    tracks.addLayer(poly);
    updateStats(); snapshot();
  });
  g.on('addpoint', ev=>{
    const m = L.marker(ev.point.getLatLng());
    m.feature = {type:'Feature', properties:{name: ev.point_name || `WP ${waypointCounter}`}};
    wpts.addLayer(m); waypointCounter++; updateStats(); snapshot();
  });
  g.addTo(map);
}

// Exporters
function saveAsGPX(){
  const gpx = toGPX(collectGeoJSON(), {creator: 'GPX Pro', featureTitle: p=>(p&&p.name)||'Trace'});
  saveAs(new Blob([gpx], {type:'application/gpx+xml;charset=utf-8'}), 'trace.gpx');
}
function saveAsKML(){
  const kml = tokml(collectGeoJSON(), {name:'name'});
  saveAs(new Blob([kml], {type:'application/vnd.google-earth.kml+xml;charset=utf-8'}), 'trace.kml');
}

// Elevation with batching (Open-Elevation allows ~100 points per request)
async function computeElevationForAll(){
  elevCtl.clear();
  let totalUp=0, totalDown=0;
  const lines = [];
  tracks.eachLayer(l=> lines.push(l));

  for (const l of lines){
    const gj = l.toGeoJSON();
    const lengthKm = turf.length(gj, {units:'kilometers'});
    if (lengthKm===0) continue;
    const samples = Math.max(2, Math.min(1000, Math.ceil((lengthKm*1000)/40))); // ~40m
    const lineLL = turf.lineString(gj.geometry.coordinates);
    const coords = [];
    for (let i=0;i<samples;i++){
      const d = (i/(samples-1))*lengthKm;
      const pt = turf.along(lineLL, d, {units:'kilometers'});
      coords.push(pt.geometry.coordinates); // [lng,lat]
    }
    const elevations = await fetchElevationsBatched(coords, 100);
    if (!elevations) continue;
    const latlngs = coords.map((c,i)=>[c[1],c[0], elevations[i]]);
    for (let i=1;i<latlngs.length;i++){
      const dz = latlngs[i][2]-latlngs[i-1][2];
      if (dz>0) totalUp += dz; else totalDown += -dz;
    }
    elevCtl.addData({ type:'Feature', geometry:{ type:'LineString', coordinates: latlngs.map(x=>[x[1],x[0],x[2]]) } });
  }
  ascentEl.textContent = Math.round(totalUp);
  descentEl.textContent = Math.round(totalDown);
}

async function fetchElevationsBatched(lnglatList, batchSize=100){
  try{
    const res = new Array(lnglatList.length);
    for (let i=0;i<lnglatList.length;i+=batchSize){
      const chunk = lnglatList.slice(i, i+batchSize);
      const locs = chunk.map(c=>({latitude:c[1], longitude:c[0]}));
      const r = await fetch('https://api.open-elevation.com/api/v1/lookup', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({locations: locs})
      });
      if (!r.ok) return null;
      const data = await r.json();
      for (let j=0;j<chunk.length;j++) res[i+j] = data.results[j].elevation;
      await new Promise(s=>setTimeout(s, 200)); // polite delay
    }
    return res;
  }catch(e){ console.warn('elevation error', e); return null; }
}

// Stage split
function splitIntoStages(targetKm=20){
  const lines = [];
  tracks.eachLayer(l=> lines.push(l.toGeoJSON()));
  if (!lines.length){ alert('Aucune trace'); return; }
  let merged = lines[0];
  for (let i=1;i<lines.length;i++){
    merged = turf.lineString(merged.geometry.coordinates.concat(lines[i].geometry.coordinates));
  }
  const totalKm = turf.length(merged, {units:'kilometers'});
  const n = Math.max(1, Math.ceil(totalKm/targetKm));
  tracks.clearLayers();
  const colors = ['#e53935','#8e24aa','#3949ab','#00897b','#fbc02d','#5d4037','#1e88e5','#d81b60','#43a047','#fb8c00'];
  for (let i=0;i<n;i++){
    const startDist = i*targetKm;
    const endDist = Math.min(totalKm, (i+1)*targetKm);
    const seg = turf.lineSliceAlong(merged, startDist, endDist, {units:'kilometers'});
    const latlngs = seg.geometry.coordinates.map(c=>[c[1],c[0]]);
    const layer = L.polyline(latlngs, {weight:4, opacity:0.95, color: colors[i%colors.length]});
    layer.feature = {type:'Feature', properties:{name:`Étape ${i+1}`}};
    tracks.addLayer(layer);
  }
  stagesEl.textContent = n;
  updateStats(); snapshot();
}

// IGN basemap
function activateIGN(){
  const key = ignKeyIn.value.trim();
  if (!key){ alert('Renseigne ta clé IGN'); return; }
  const ign = L.tileLayer(
    `https://wxs.ign.fr/${key}/geoportail/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.MAPS.SCAN-EXPRESS.STANDARD&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`,
    { maxZoom:18, attribution:'© IGN' }
  );
  ign.addTo(map);
}

// ORS routing
async function routeWithORS(latlngs, apiKey){
  if (!latlngs || latlngs.length<2) return null;
  const coords = latlngs.map(ll=>[ll.lng, ll.lat]);
  const simplified = turf.simplify(turf.lineString(coords), {tolerance: 0.0007, highQuality:true});
  const body = {coordinates: simplified.geometry.coordinates, preference:'recommended', profile:'foot-hiking', format:'geojson', instructions:false};
  const res = await fetch('https://api.openrouteservice.org/v2/directions/foot-hiking/geojson',{
    method:'POST', headers:{'Content-Type':'application/json','Authorization': apiKey}, body: JSON.stringify(body)
  });
  if (!res.ok){ console.warn('ORS error', res.status, await res.text()); return null; }
  const data = await res.json();
  return data.features[0].geometry.coordinates.map(c=>[c[1],c[0]]);
}

// Autosave
function autosave(){
  try{
    localStorage.setItem('gpxpro_last', JSON.stringify(collectGeoJSON()));
  }catch(e){}
}
saveBtn.addEventListener('click', autosave);
clearSave.addEventListener('click', ()=>{ localStorage.removeItem('gpxpro_last'); alert('Autosauvegarde vidée'); });

// Export PDF (map + elevation + stats)
async function exportAsPDF(){
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({orientation:'portrait', unit:'pt', format:'a4'});
  const mapCanvas = await html2canvas(document.getElementById('map'), {useCORS:true, scale:2});
  const elevCanvas = await html2canvas(document.getElementById('elev'), {useCORS:true, scale:2});
  const pageW = pdf.internal.pageSize.getWidth(), margin=24;
  const mapW = pageW - margin*2, mapH = mapW * (mapCanvas.height/mapCanvas.width);
  pdf.addImage(mapCanvas.toDataURL('image/png'), 'PNG', margin, margin, mapW, Math.min(380,mapH));
  pdf.setFontSize(14); pdf.text('Fiche rando', margin, 420);
  pdf.setFontSize(11);
  pdf.text(`Distance: ${distanceEl.textContent} km`, margin, 440);
  pdf.text(`D+: ${ascentEl.textContent} m   D-: ${descentEl.textContent} m`, margin, 456);
  pdf.text(`Waypoints: ${wpsEl.textContent}   Étapes: ${stagesEl.textContent}`, margin, 472);
  pdf.text(`ETA (Naismith): ${etaEl.textContent}`, margin, 488);
  pdf.addImage(elevCanvas.toDataURL('image/png'), 'PNG', margin, 520, mapW, 200);
  pdf.save('fiche-rando.pdf');
}

// Initial setup
function init(){
  // Theme
  const pref = localStorage.getItem('gpxpro_theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
  applyTheme(pref);

  // Restore last autosave
  const saved = localStorage.getItem('gpxpro_last');
  if (saved){
    try{
      const fc = JSON.parse(saved);
      addGeoJSONToLayers(fc);
      map.fitBounds(tracks.getBounds().isValid()?tracks.getBounds():map.getBounds());
      updateStats();
    }catch(e){}
  }
  // Initial history snapshot
  snapshot();
}
init();
