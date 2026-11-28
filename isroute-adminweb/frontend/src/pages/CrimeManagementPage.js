import React, { useCallback, useState, useEffect, useMemo, useRef } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { apiService, incidentQuery, isManagedIncident, recordData } from '../services/apiService';
import { newCrimeSaveId, rememberCrimeSave, restoreCrimeSave, watchCrimeSave } from '../services/crimeSave';
import { useAuth } from '../context/AuthContext';
import { useBarangayBoundaries } from '../hooks/useBarangayBoundaries';
import { formatScheduleTime, getTimePeriod, useMapSchedule } from '../hooks/useMapSchedule';
import ScheduleTimeInput from '../components/ScheduleTimeInput';
import { ASSIGNED_BOUNDARY_COLOR, getBoundaryBounds } from '../utils/barangayMap';
import { db } from '../services/firebaseConfig';
import { doc, getDocFromServer, onSnapshot } from 'firebase/firestore';
import { logActivity, ACTIONS } from '../services/activityLogger';
import { RotateCcw, Plus, AlertCircle, CheckCircle, Archive, MapPin, X, ChevronLeft, ChevronRight, Eye, CheckSquare } from 'lucide-react';

/* ── MapLibre location-picker HTML (embedded in iframe) ── */
const mapPickerHtml = feature => {
  const boundary = feature ? { feature, bounds: getBoundaryBounds([feature]).toArray() } : null;
  const boundaryJson = JSON.stringify(boundary).replace(/</g, '\\u003c');
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<script src="https://cdn.jsdelivr.net/npm/maplibre-gl@4.0.0/dist/maplibre-gl.min.js"></script>
<link href="https://cdn.jsdelivr.net/npm/maplibre-gl@4.0.0/dist/maplibre-gl.min.css" rel="stylesheet"/>
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%;font-family:'Segoe UI',sans-serif}
#map{position:absolute;inset:0}
#assigned-barangay-outline{position:absolute;inset:0;width:100%;height:100%;z-index:1;pointer-events:none}
#map .maplibregl-marker{z-index:2}
#searchWrap{position:absolute;top:12px;left:12px;right:12px;z-index:20;display:flex;gap:8px}
#searchInput{flex:1;padding:11px 16px;border-radius:14px;border:none;font-size:14px;
  background:rgba(255,255,255,0.97);box-shadow:0 4px 20px rgba(0,0,0,0.2);outline:none}
#searchBtn{padding:11px 14px;border-radius:14px;border:none;background:#2563EB;color:#fff;cursor:pointer;
  font-size:14px;box-shadow:0 4px 16px rgba(37,99,235,0.4);white-space:nowrap}
#suggestions{position:absolute;top:64px;left:12px;right:12px;z-index:19;
  background:#fff;border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,0.15);display:none;overflow:hidden}
.sug{padding:11px 16px;font-size:13px;cursor:pointer;border-bottom:1px solid #f1f5f9}
.sug:hover{background:#EFF6FF}
.sug-n{font-weight:700;color:#0F172A}
.sug-a{font-size:11px;color:#64748B}
#msg{position:absolute;top:66px;left:12px;right:12px;z-index:20;padding:9px 14px;
  border-radius:10px;font-size:13px;font-weight:600;display:none;text-align:center}
#ctrls{position:absolute;right:12px;top:74px;z-index:20;display:flex;flex-direction:column;gap:8px}
.fab{width:42px;height:42px;border-radius:12px;border:none;cursor:pointer;font-size:17px;
  background:rgba(255,255,255,0.95);box-shadow:0 2px 12px rgba(0,0,0,0.18);transition:transform .15s}
.fab:active{transform:scale(0.91)}
.fab.pri{background:linear-gradient(135deg,#2563EB,#1D4ED8);color:#fff}
#card{position:absolute;bottom:0;left:0;right:0;z-index:30;
  background:rgba(8,18,37,0.97);border-radius:24px 24px 0 0;padding:0 18px 28px;
  transform:translateY(100%);transition:transform .38s cubic-bezier(.34,1.46,.64,1)}
#card.open{transform:translateY(0)}
#handle{width:40px;height:4px;border-radius:2px;background:#334155;margin:13px auto 16px}
#cname{font-size:13px;font-weight:600;color:#F8FAFC;margin-bottom:10px;
  line-height:1.5;word-break:break-word;white-space:normal}
#caddr{font-size:12px;color:#64748B;margin-bottom:14px;line-height:1.5;display:none}
#crow{display:flex;gap:10px;margin-bottom:16px}
.cb{flex:1;background:#0F172A;border-radius:12px;padding:10px 12px}
.cl{font-size:9px;color:#475569;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;margin-bottom:3px}
.cv{font-size:15px;font-weight:800;color:#60A5FA}
#confBtn{width:100%;padding:14px;border-radius:16px;border:none;cursor:pointer;
  font-size:15px;font-weight:800;background:linear-gradient(135deg,#2563EB,#1D4ED8);color:#fff;
  box-shadow:0 5px 20px rgba(37,99,235,0.5);transition:transform .15s}
#confBtn:active{transform:scale(0.97)}
#closeCard{position:absolute;top:13px;right:18px;background:none;border:none;cursor:pointer;font-size:18px;color:#64748B}
@keyframes dp{from{transform:translateY(-30px) scale(0.5);opacity:0}to{transform:translateY(0) scale(1);opacity:1}}
.pin{cursor:pointer;animation:dp .4s cubic-bezier(.34,1.56,.64,1)}
</style>
</head>
<body>
<div id="map"></div>
<canvas id="assigned-barangay-outline" aria-hidden="true" hidden></canvas>
<div id="searchWrap">
  <input id="searchInput" placeholder="Search places, address, or coordinates…" autocomplete="off"/>
  <button id="searchBtn">🔍 Search</button>
</div>
<div id="suggestions"></div>
<div id="msg"></div>
<div id="ctrls">
  <button class="fab pri" id="gpsBtn">📍</button>
  <button class="fab" id="ziBtn">+</button>
  <button class="fab" id="zoBtn">−</button>
  <button class="fab" id="styBtn">🗺</button>
</div>
<div id="card">
  <div id="handle"></div>
  <button id="closeCard">✕</button>
  <div id="cname">Unnamed Location</div>
  <div id="caddr"></div>
  <div id="crow">
    <div class="cb"><div class="cl">Latitude</div><div class="cv" id="clat">—</div></div>
    <div class="cb"><div class="cl">Longitude</div><div class="cv" id="clng">—</div></div>
  </div>
  <button id="confBtn">✅ Confirm Location</button>
</div>
<script>
var selLat=null,selLng=null,selName='',selAddr='';
var curMarker=null,isSat=false,stmr=null;
var osmSt={version:8,sources:{o:{type:'raster',tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],tileSize:256}},layers:[{id:'o',type:'raster',source:'o'}]};
var satSt={version:8,sources:{s:{type:'raster',tiles:['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],tileSize:256}},layers:[{id:'s',type:'raster',source:'s'}]};
var assignedBoundary=${boundaryJson};
var map=new maplibregl.Map({
  container:'map',style:osmSt,center:[122.9697,10.6881],zoom:14,attributionControl:false,
  bounds:assignedBoundary ? assignedBoundary.bounds : undefined,
  fitBoundsOptions:{padding:{top:78,right:66,bottom:34,left:34},maxZoom:16,duration:0}
});
if(assignedBoundary){
  var boundaryCanvas=document.getElementById('assigned-barangay-outline');
  var outline=boundaryCanvas.getContext('2d');
  var geometry=assignedBoundary.feature.geometry;
  var polygons=geometry.type==='Polygon' ? [geometry.coordinates] : geometry.coordinates;

  function drawBoundary(){
    var mapCanvas=map.getCanvas();
    var width=mapCanvas.clientWidth,height=mapCanvas.clientHeight;
    if(!width||!height)return;
    if(boundaryCanvas.width!==mapCanvas.width)boundaryCanvas.width=mapCanvas.width;
    if(boundaryCanvas.height!==mapCanvas.height)boundaryCanvas.height=mapCanvas.height;
    outline.setTransform(boundaryCanvas.width/width,0,0,boundaryCanvas.height/height,0,0);
    outline.clearRect(0,0,width,height);
    outline.beginPath();
    polygons.forEach(function(polygon){
      polygon.forEach(function(ring){
        ring.forEach(function(coordinates,index){
          var point=map.project(coordinates);
          if(index===0)outline.moveTo(point.x,point.y);
          else outline.lineTo(point.x,point.y);
        });
        outline.closePath();
      });
    });
    outline.lineJoin='round';
    outline.strokeStyle='#ffffff';
    outline.lineWidth=7;
    outline.stroke();
    outline.strokeStyle='${ASSIGNED_BOUNDARY_COLOR}';
    outline.lineWidth=4;
    outline.stroke();
  }

  if(outline){
    boundaryCanvas.hidden=false;
    map.on('move',drawBoundary);
    map.on('resize',drawBoundary);
    map.once('load',drawBoundary);
    drawBoundary();
  }
}
function mkPin(){
  var d=document.createElement('div');
  d.className='pin';
  d.innerHTML='<svg width="32" height="44" viewBox="0 0 32 44"><path d="M16 0C7.163 0 0 7.163 0 16c0 10 16 28 16 28S32 26 32 16C32 7.163 24.837 0 16 0z" fill="#2563EB"/><circle cx="16" cy="16" r="6" fill="white"/></svg>';
  return d;
}
function showMsg(t,err){
  var e=document.getElementById('msg');
  e.textContent=t;e.style.display='block';
  e.style.background=err?'rgba(220,38,38,0.9)':'rgba(37,99,235,0.9)';
  e.style.color='#fff';
  setTimeout(function(){e.style.display='none';},3000);
}
function placePin(lat,lng,name,addr){
  selLat=lat;selLng=lng;selName=name||'';selAddr=addr||'';
  if(curMarker) curMarker.remove();
  curMarker=new maplibregl.Marker({element:mkPin(),anchor:'bottom'}).setLngLat([lng,lat]).addTo(map);
  // Show full address in the card
  document.getElementById('cname').textContent=name||'Dropped Pin';
  document.getElementById('cname').title=name||'';
  document.getElementById('caddr').textContent='';
  document.getElementById('clat').textContent=lat.toFixed(6);
  document.getElementById('clng').textContent=lng.toFixed(6);
  document.getElementById('card').classList.add('open');
}
map.on('click',function(e){
  placePin(e.lngLat.lat,e.lngLat.lng,'Locating...','');
  fetch('https://nominatim.openstreetmap.org/reverse?format=json&lat='+e.lngLat.lat+'&lon='+e.lngLat.lng)
    .then(function(r){return r.json();})
    .then(function(d){
      // Use the full display_name as the address
      var fullAddr=d.display_name||'';
      selName=fullAddr;selAddr='';
      document.getElementById('cname').textContent=fullAddr||'Dropped Pin';
      document.getElementById('cname').title=fullAddr;
      document.getElementById('caddr').textContent='';
    }).catch(function(){document.getElementById('cname').textContent='Dropped Pin';});
});
function clearSug(){
  document.getElementById('suggestions').style.display='none';
  document.getElementById('suggestions').innerHTML='';
}
function doSearch(){
  clearSug();
  var q=document.getElementById('searchInput').value.trim();
  if(!q){showMsg('Please enter a search term',true);return;}
  showMsg('Searching…',false);
  fetch('https://nominatim.openstreetmap.org/search?format=json&q='+encodeURIComponent(q)+'&limit=1')
    .then(function(r){return r.json();})
    .then(function(data){
      if(!data.length){showMsg('No results found',true);return;}
      var r=data[0];
      var lat=parseFloat(r.lat),lng=parseFloat(r.lon);
      // Use the full display_name as the address name
      map.flyTo({center:[lng,lat],zoom:16,duration:1200});
      placePin(lat,lng,r.display_name,r.display_name);
      showMsg('Location found!',false);
    }).catch(function(){showMsg('Search failed',true);});
}
document.getElementById('searchBtn').addEventListener('click',doSearch);
document.getElementById('searchInput').addEventListener('keydown',function(e){if(e.key==='Enter')doSearch();});
document.getElementById('searchInput').addEventListener('input',function(){
  var q=this.value.trim();
  clearTimeout(stmr);
  if(q.length<3){clearSug();return;}
  stmr=setTimeout(function(){
    fetch('https://nominatim.openstreetmap.org/search?format=json&q='+encodeURIComponent(q)+'&limit=5')
      .then(function(r){return r.json();})
      .then(function(data){
        var el=document.getElementById('suggestions');
        if(!data.length){clearSug();return;}
        el.innerHTML='';
        data.forEach(function(r){
          var p=r.display_name.split(',');
          var d=document.createElement('div');
          d.className='sug';
          d.innerHTML='<div class="sug-n">'+p[0]+'</div><div class="sug-a">'+p.slice(1,3).join(',').trim()+'</div>';
          d.onclick=function(){
            document.getElementById('searchInput').value=p[0];
            clearSug();
            var lat=parseFloat(r.lat),lng=parseFloat(r.lon);
            map.flyTo({center:[lng,lat],zoom:16,duration:1200});
            // Use full display_name for the confirmed location
            placePin(lat,lng,r.display_name,r.display_name);
          };
          el.appendChild(d);
        });
        el.style.display='block';
      }).catch(function(){clearSug();});
  },400);
});
document.getElementById('gpsBtn').addEventListener('click',function(){
  if(!navigator.geolocation){showMsg('GPS not supported',true);return;}
  showMsg('Getting location…',false);
  navigator.geolocation.getCurrentPosition(function(p){
    var lat=p.coords.latitude,lng=p.coords.longitude;
    map.flyTo({center:[lng,lat],zoom:16,duration:1000});
    var coordinates=lat.toFixed(6)+', '+lng.toFixed(6);
    placePin(lat,lng,coordinates,'');
    fetch('https://nominatim.openstreetmap.org/reverse?format=json&lat='+lat+'&lon='+lng)
      .then(function(r){return r.json();})
      .then(function(d){
        if(selLat!==lat||selLng!==lng||!d||!d.display_name)return;
        selName=d.display_name;
        document.getElementById('cname').textContent=d.display_name;
        document.getElementById('cname').title=d.display_name;
      }).catch(function(){});
    showMsg('Location set!',false);
  },function(){showMsg('GPS unavailable',true);},{enableHighAccuracy:true,timeout:10000});
});
document.getElementById('ziBtn').addEventListener('click',function(){map.zoomIn();});
document.getElementById('zoBtn').addEventListener('click',function(){map.zoomOut();});
document.getElementById('styBtn').addEventListener('click',function(){
  isSat=!isSat;
  map.setStyle(isSat?satSt:osmSt);
  this.textContent=isSat?'🛰':'🗺';
});
document.getElementById('closeCard').addEventListener('click',function(){document.getElementById('card').classList.remove('open');});
document.getElementById('confBtn').addEventListener('click',function(){
  if(selLat===null){showMsg('Please tap the map first',true);return;}
  window.parent.postMessage({type:'locationConfirmed',payload:{lat:selLat,lng:selLng,name:selName,address:selAddr}},'*');
});
</script>
</body>
</html>`;
};

// ── Time-period helpers ───────────────────────────────────────────────────────
const TIME_PERIODS = [
  { key: 'all', label: 'All', icon: '🗓️' },
  { key: 'morning', label: 'Day', icon: '☀️', hint: 'Configurable day hours' },
  { key: 'night', label: 'Night', icon: '🌙', hint: 'Configurable night hours' },
];

// ── Single source of truth for incident types (matches mobile app) ──
const INCIDENT_TYPES = [
  { value: 'Theft', label: 'Theft', color: 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/20' },
  { value: 'Robbery', label: 'Robbery', color: 'bg-orange-50 dark:bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-500/20' },
  { value: 'Harassment', label: 'Harassment', color: 'bg-pink-50 dark:bg-pink-500/10 text-pink-700 dark:text-pink-300 border-pink-200 dark:border-pink-500/20' },
  { value: 'Accident', label: 'Accident', color: 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/20' },
  { value: 'Suspicious Activity', label: 'Suspicious Activity', color: 'bg-cyan-50 dark:bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-500/20' },
  { value: 'Other', label: 'Other', color: 'bg-slate-50 dark:bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-500/20' },
];

// Map from lowercase → type definition for fast lookup
const TYPE_MAP = Object.fromEntries(INCIDENT_TYPES.map(t => [t.value.toLowerCase(), t]));

const getTypeBadge = (rawType) => {
  if (!rawType) return { label: 'Unknown', cls: INCIDENT_TYPES[5].color };
  const match = TYPE_MAP[rawType.toLowerCase()];
  if (match) return { label: match.label, cls: match.color };
  // Custom 'Other' text from mobile — show as-is with slate badge
  const label = rawType.charAt(0).toUpperCase() + rawType.slice(1);
  return { label, cls: INCIDENT_TYPES[5].color };
};

const toIncidentDate = (value) => {
  if (!value) return null;
  const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const normalizeIncident = (incident) => ({
  ...incident,
  type: incident.type || incident.incidentType || incident.crimeType || incident.crime_type || '',
  timestamp: toIncidentDate(incident.timestamp) ||
    toIncidentDate(incident.createdAt) ||
    toIncidentDate(incident.created_at),
});

const getIncidentCoordinates = (incident = {}) => {
  const nestedCoordinates = incident.coordinates || incident.coords || {};
  const latitude = incident.latitude ?? incident.lat ?? nestedCoordinates.latitude ?? nestedCoordinates.lat;
  const longitude = incident.longitude ?? incident.lng ?? nestedCoordinates.longitude ?? nestedCoordinates.lng;
  if (latitude == null || longitude == null || latitude === '' || longitude === '') return null;

  const parsedLatitude = Number(latitude);
  const parsedLongitude = Number(longitude);
  if (!Number.isFinite(parsedLatitude) || !Number.isFinite(parsedLongitude)) return null;
  return { latitude: parsedLatitude, longitude: parsedLongitude };
};

const getIncidentLocation = (incident = {}) => {
  const locationValues = [incident.location, incident.address, incident.formattedAddress, incident.placeName];
  const location = locationValues
    .map(value => typeof value === 'string' ? value.trim() : '')
    .find(value => value && !['my current location', 'current location'].includes(value.toLowerCase()));
  if (location) return location;

  const coordinates = getIncidentCoordinates(incident);
  if (coordinates) return `${coordinates.latitude.toFixed(6)}, ${coordinates.longitude.toFixed(6)}`;

  const barangay = incident.barangayName || incident.brgy || incident.barangay;
  if (barangay) return barangay;
  return 'Location unavailable';
};

const getReporterOrReviewerName = (incident) => {
  const isTanodSubmission = incident.reportedByRole === 'tanod' || incident.source === 'tanod-app';
  const rawName = isTanodSubmission
    ? incident.reportedByName || incident.statusChangedBy
    : incident.statusChangedBy;
  const name = typeof rawName === 'string' ? rawName.trim() : '';

  return name.toLowerCase() === 'tanod officer' ? '' : name;
};

const getIncidentActionStates = (incident) => {
  const status = String(incident.status || 'pending').trim().toLowerCase();
  return {
    confirmDisabled: ['pending', 'fabricated', 'duplicated', 'unverified', 'active', 'verified', 'approved'].includes(status),
    archiveDisabled: ['pending', 'verify'].includes(status),
  };
};

const getIncidentStatus = (incident) => String(incident.status || '').trim().toLowerCase();
const isAdminActiveIncident = (incident) => getIncidentStatus(incident) === 'active';
const isAdminSolvedIncident = (incident) => getIncidentStatus(incident) === 'solved';
const isAdminArchivedIncident = (incident) => getIncidentStatus(incident) === 'archived';
const isProcessedAdminIncident = (incident) =>
  ['active', 'verified', 'approved', 'solved', 'archived'].includes(getIncidentStatus(incident));

const cleanDisplayName = (value) => {
  if (typeof value !== 'string') return '';
  const name = value.trim();
  return ['unknown', 'unknown user', 'tanod officer', 'not specified'].includes(name.toLowerCase()) ? '' : name;
};

const getFirebaseProfileName = (profile) => {
  const fullName = [
    profile.fullName,
    profile.name,
    profile.displayName,
    [profile.firstName, profile.middleName, profile.lastName].filter(Boolean).join(' '),
  ];
  return fullName.map(cleanDisplayName).find(Boolean) || '';
};

const getReporterProfileCollections = (role, source) => {
  const normalizedRole = String(role || '').toLowerCase();
  if (normalizedRole === 'tanod' || source === 'tanod-app') return ['admins', 'tanods'];
  if (normalizedRole === 'user' || source === 'user_app') return ['users'];
  return ['users', 'admins', 'tanods'];
};

const watchProfileFullName = (uid, collections, onName, onReady) => {
  if (!uid || uid === 'unknown') {
    onReady();
    return () => {};
  }

  let active = true;
  let readyCollections = new Set();
  let readyNotified = false;
  const namesByCollection = {};
  const subscriptions = collections.map((collectionName) => {
    const markReady = () => {
      if (readyCollections.has(collectionName)) return;
      readyCollections.add(collectionName);
      if (!readyNotified && readyCollections.size === collections.length) {
        readyNotified = true;
        onReady();
      }
    };
    const updateName = (name) => {
      if (!active) return;
      namesByCollection[collectionName] = name;
      onName(collections.map(nameCollection => namesByCollection[nameCollection]).find(Boolean) || '');
      markReady();
    };

    return onSnapshot(
      doc(db, collectionName, uid),
      snapshot => updateName(snapshot.exists() ? getFirebaseProfileName(snapshot.data()) : ''),
      () => updateName('')
    );
  });

  return () => {
    active = false;
    subscriptions.forEach(unsubscribe => unsubscribe());
  };
};

const getStatusBadge = (status) => {
  switch ((status || 'active').toLowerCase()) {
    case 'active': return 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/20';
    case 'solved': return 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/20';
    case 'archived': return 'bg-slate-50 dark:bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-500/20';
    default: return 'bg-slate-50 dark:bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-500/20';
  }
};

const filterBySearch = (list, q) => {
  if (!q || !q.trim()) return list;
  const lq = q.toLowerCase().trim();
  return list.filter(item => {
    const id = (item.id || '').toLowerCase();
    const type = (item.crime_type || item.crimeType || item.type || '').toLowerCase();
    const location = getIncidentLocation(item).toLowerCase();
    const complainant = (item.complainant || '').toLowerCase();
    const respondent = (item.respondent || '').toLowerCase();
    const description = (item.description || '').toLowerCase();
    const date = item.timestamp ? new Date(item.timestamp).toLocaleString().toLowerCase() : '';
    const status = (item.status || 'active').toLowerCase();
    return id.includes(lq) || type.includes(lq) || location.includes(lq) ||
      complainant.includes(lq) || respondent.includes(lq) ||
      description.includes(lq) || date.includes(lq) || status.includes(lq);
  });
};

const newIncidentForm = () => ({
  latitude: '',
  longitude: '',
  location: '',
  crimeType: 'Theft',
  timestamp: new Date().toISOString().slice(0, 16),
  complainant: '',
  complainant_gender: '',
  respondent: '',
  respondent_gender: '',
  involved_person_name: '',
  involved_person_gender: '',
  description: '',
  incidentStatus: 'active',
});

const CrimeManagementPage = () => {
  const [crimes, setCrimes] = useState([]);
  const [archivedCrimes, setArchivedCrimes] = useState([]);
  const [solvedCrimes, setSolvedCrimes] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const location = useLocation();
  const { admin, assignedBarangayPsgc, isBrgyAdmin, isSuperAdmin } = useAuth();
  const barangayFilter = isBrgyAdmin ? assignedBarangayPsgc || '' : null;
  const { incidentId: requestedIncidentId } = useParams();
  const [directError, setDirectError] = useState('');
  const [activeTab, setActiveTab] = useState(location.state?.tab || 'active');
  const [currentPage, setCurrentPage] = useState(1);

  // Highlight from notification bell click
  const [highlightId, setHighlightId] = useState(location.state?.highlightId || null);

  // Sync tab if navigated here from dashboard or notification bell
  useEffect(() => {
    if (location.state?.tab) {
      setActiveTab(location.state.tab);
      setCurrentPage(1);
    }
    if (location.state?.highlightId) {
      setHighlightId(location.state.highlightId);
      const t = setTimeout(() => setHighlightId(null), 4000);
      return () => clearTimeout(t);
    }
  }, [location.state?.tab, location.state?.highlightId]);
  const PAGE_SIZE = 10;
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [savingIncident, setSavingIncident] = useState(false);
  const [queuedCrimeSave, setQueuedCrimeSave] = useState(null);
  const [formSaveError, setFormSaveError] = useState('');
  const [saveNotice, setSaveNotice] = useState('');
  const saveInFlight = useRef(false);
  const pendingCrimeSave = useRef(null);
  const [editingId, setEditingId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [formData, setFormData] = useState(newIncidentForm);
  const [otherCrimeType, setOtherCrimeType] = useState('');

  // Incident detail modal state
  const [detailModal, setDetailModal] = useState(null); // crime object or null
  const detailCoordinates = detailModal ? getIncidentCoordinates(detailModal) : null;
  const [modalReporterLookup, setModalReporterLookup] = useState({ reporterId: '', name: '', loading: false });
  const [modalVerifiedByLookup, setModalVerifiedByLookup] = useState({ incidentId: '', name: '', loading: false, verified: false });
  const selectedIncidentId = detailModal?.id || '';
  const modalReporterId = String(detailModal?.reportedBy || detailModal?.reportedByUid || detailModal?.reporterId || detailModal?.userId || '');
  const modalReporterRole = detailModal?.reportedByRole || '';
  const modalIncidentSource = detailModal?.source || '';
  const modalReporterStoredName = cleanDisplayName(detailModal?.reportedByName) || cleanDisplayName(detailModal?.reporterName);
  const modalHasReporterMetadata = Boolean(modalReporterId || modalReporterRole || modalIncidentSource || modalReporterStoredName);
  const modalIsIncidentReport = detailModal?._recordSource === 'incident'
    || Boolean(modalReporterId || modalReporterRole || modalIncidentSource);

  // Map picker modal state
  const [showMapModal, setShowMapModal] = useState(false);
  const [pickedName, setPickedName] = useState('');
  const iframeRef = useRef(null);
  const { features: barangayFeatures, loading: boundaryLoading } = useBarangayBoundaries(Boolean(barangayFilter));
  const pickerBoundary = barangayFilter ? barangayFeatures.find(feature => feature.properties.psgc === barangayFilter) : null;
  const pickerHtml = useMemo(() => mapPickerHtml(pickerBoundary), [pickerBoundary]);

  // Photo lightbox state — photos loaded on demand from incident_photos collection
  const [photoModal, setPhotoModal] = useState(null);

  // Solve confirmation state — { id, name } of the crime being solved
  const [solveModal, setSolveModal] = useState(null); // { id, name } | null
  const [solveReason, setSolveReason] = useState('');
  const [solvingId, setSolvingId] = useState(null); // tracks in-progress solve request

  // Archive confirmation state — requires an audit reason before the status changes.
  const [archiveModal, setArchiveModal] = useState(null); // { incident, recordSource } | null
  const [archiveReason, setArchiveReason] = useState('');
  const [archiveError, setArchiveError] = useState('');
  const [archivingId, setArchivingId] = useState(null);

  // Confirmation state for user-reported incident actions
  const [incidentActionModal, setIncidentActionModal] = useState(null); // { action, incident } | null
  const [incidentActionSaving, setIncidentActionSaving] = useState(false);
  const incidentActionInFlight = useRef(false);
  const [incidentResultAlert, setIncidentResultAlert] = useState(null);

  // ── Time-period filter state ──────────────────────────────────────────────
  const [timePeriod, setTimePeriod] = useState('all');
  const { boundaries, changeBoundary } = useMapSchedule(isSuperAdmin);
  const [showBoundarySettings, setShowBoundarySettings] = useState(false);

  // Derived filtered lists (confirmed user reports stay in the active incident list)
  const filteredCrimes = React.useMemo(() => {
    if (timePeriod === 'all') return crimes;
    return crimes.filter(c => c.timestamp && getTimePeriod(c.timestamp, boundaries) === timePeriod);
  }, [crimes, timePeriod, boundaries]);

  const filteredActiveReports = React.useMemo(() => {
    const activeReports = incidents.filter(isAdminActiveIncident);
    if (timePeriod === 'all') return activeReports;
    return activeReports.filter(i => i.timestamp && getTimePeriod(i.timestamp, boundaries) === timePeriod);
  }, [incidents, timePeriod, boundaries]);

  const filteredArchived = React.useMemo(() => {
    const archivedItems = [
      ...archivedCrimes.map(crime => ({ ...crime, _recordSource: 'crime' })),
      ...incidents.filter(isAdminArchivedIncident).map(incident => ({ ...incident, _recordSource: 'incident' })),
    ];
    if (timePeriod === 'all') return archivedItems;
    return archivedItems.filter(item => item.timestamp && getTimePeriod(item.timestamp, boundaries) === timePeriod);
  }, [archivedCrimes, incidents, timePeriod, boundaries]);

  const filteredIncidents = React.useMemo(() => {
    const reports = incidents.filter(i => !isProcessedAdminIncident(i));
    if (timePeriod === 'all') return reports;
    return reports.filter(i => i.timestamp && getTimePeriod(i.timestamp, boundaries) === timePeriod);
  }, [incidents, timePeriod, boundaries]);

  const filteredSolved = React.useMemo(() => {
    const solvedItems = [
      ...solvedCrimes.map(crime => ({ ...crime, _recordSource: 'crime' })),
      ...incidents.filter(isAdminSolvedIncident).map(incident => ({ ...incident, _recordSource: 'incident' })),
    ];
    if (timePeriod === 'all') return solvedItems;
    return solvedItems.filter(item => item.timestamp && getTimePeriod(item.timestamp, boundaries) === timePeriod);
  }, [solvedCrimes, incidents, timePeriod, boundaries]);

  const openPhotoModal = async (incidentId) => {
    const request = { incidentId, photos: [], index: 0, loading: true };
    setPhotoModal(request);
    try {
      const chunks = await apiService.getIncidentPhotos(incidentId);
      const chunkMap = {};
      chunks.forEach(({ photoIndex, chunkIndex, chunk, dataUrl }) => {
        if (dataUrl) {
          // Legacy single-document format
          if (!chunkMap[photoIndex ?? 0]) chunkMap[photoIndex ?? 0] = {};
          chunkMap[photoIndex ?? 0].full = dataUrl;
        } else if (chunk != null) {
          if (!chunkMap[photoIndex]) chunkMap[photoIndex] = {};
          chunkMap[photoIndex][chunkIndex] = chunk;
        }
      });

      // Reconstruct each photo from its ordered chunks
      const photos = Object.keys(chunkMap)
        .sort((a, b) => Number(a) - Number(b))
        .map(pi => {
          const entry = chunkMap[pi];
          if (entry.full) return entry.full;
          return Object.keys(entry)
            .sort((a, b) => Number(a) - Number(b))
            .map(ci => entry[ci])
            .join('');
        })
        .filter(Boolean);

      setPhotoModal(current => current === request ? { ...request, photos, loading: false } : current);
    } catch (err) {
      console.error('Failed to load photos:', err);
      setPhotoModal(current => current === request ? { ...request, loading: false, error: true } : current);
    }
  };


  useEffect(() => {
    if (!requestedIncidentId) {
      setDirectError('');
      return undefined;
    }
    let active = true;
    setDetailModal(null);
    setDirectError('');
    apiService.getIncidentById(requestedIncidentId).then(record => {
      if (!active) return;
      if (record) setDetailModal({ ...normalizeIncident(record), _recordSource: 'incident' });
      else setDirectError('Incident unavailable.');
    }).catch(() => {
      if (active) setDirectError('Incident unavailable.');
    });
    return () => { active = false; };
  }, [requestedIncidentId]);

  useEffect(() => {
    const scopedQuery = incidentQuery('incidents', barangayFilter);
    if (!scopedQuery) return undefined;
    return onSnapshot(scopedQuery, { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.fromCache) return;
      const records = snapshot.docs.map(recordData).filter(isManagedIncident).map(incident => ({
        ...normalizeIncident(incident), _recordSource: 'incident',
      }));
      setIncidents(records.sort((a, b) => (b.timestamp?.getTime() || 0) - (a.timestamp?.getTime() || 0)));
    }, error => {
      setIncidents([]);
      console.error('Failed to listen for incidents:', error);
    });
  }, [barangayFilter]);

  useEffect(() => {
    setPhotoModal(null);
    if (!selectedIncidentId) return undefined;
    const collectionName = modalIsIncidentReport ? 'incidents' : 'crimes';
    const close = () => {
      setDetailModal(current => current?.id === selectedIncidentId ? null : current);
      setPhotoModal(null);
      if (requestedIncidentId) setDirectError('Incident unavailable.');
    };
    return onSnapshot(doc(db, collectionName, selectedIncidentId), { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.fromCache) return;
      if (!snapshot.exists()) {
        close();
        return;
      }
      const record = recordData(snapshot);
      const updated = modalIsIncidentReport ? normalizeIncident(record) : record;
      setDetailModal(current => current?.id === snapshot.id ? { ...current, ...updated } : current);
    }, close);
  }, [selectedIncidentId, modalIsIncidentReport, requestedIncidentId]);

  useEffect(() => {
    if (!detailModal) {
      setModalReporterLookup({ reporterId: '', name: '', loading: false });
      setModalVerifiedByLookup({ incidentId: '', name: '', loading: false, verified: false });
      return undefined;
    }

    let active = true;
    const reporterFallback = modalReporterStoredName;
    const legacyComplainant = modalHasReporterMetadata ? '' : cleanDisplayName(detailModal.complainant);
    const initialReporterName = reporterFallback || legacyComplainant;
    const hasReporterUid = Boolean(modalReporterId && modalReporterId !== 'unknown');
    setModalReporterLookup({
      reporterId: modalReporterId,
      name: initialReporterName,
      loading: hasReporterUid && !reporterFallback,
    });

    const reporterUnsubscribers = [];
    if (hasReporterUid) {
      reporterUnsubscribers.push(watchProfileFullName(
        modalReporterId,
        getReporterProfileCollections(modalReporterRole, modalIncidentSource),
        name => {
          if (!active) return;
          setModalReporterLookup(current => current.reporterId === modalReporterId
            ? { ...current, name: name || initialReporterName }
            : current
          );
        },
        () => {
          if (!active) return;
          setModalReporterLookup(current => current.reporterId === modalReporterId
            ? { ...current, loading: false }
            : current
          );
        }
      ));
    }

    const status = String(detailModal.status || '').trim().toLowerCase();
    const verifierUid = String(detailModal.statusChangedByUid || '').trim();
    const directVerifierName = cleanDisplayName(detailModal.statusChangedBy);
    const sameReporter = verifierUid && modalReporterId
      ? verifierUid === modalReporterId
      : Boolean(directVerifierName && reporterFallback && directVerifierName.toLowerCase() === reporterFallback.toLowerCase());
    // Tanod submissions also set statusChangedBy at creation time. Treat that
    // initial stamp as the reporter, while accepting later status changes for
    // every status value (verify, fabricated, duplicated, and resolved).
    const hasDirectVerification = Boolean(directVerifierName || verifierUid) &&
      !sameReporter &&
      (Boolean(detailModal.statusChangedAt) || status !== 'pending');

    setModalVerifiedByLookup({
      incidentId: selectedIncidentId,
      name: hasDirectVerification ? directVerifierName : '',
      loading: !hasDirectVerification || (!directVerifierName && Boolean(verifierUid)),
      verified: hasDirectVerification,
    });

    let activityLogResolved = false;
    let verifierProfileResolved = !hasDirectVerification || !verifierUid;
    const finishVerifierLookup = () => {
      if (!active || !activityLogResolved || !verifierProfileResolved) return;
      setModalVerifiedByLookup(current => current.incidentId === selectedIncidentId
        ? { ...current, loading: false }
        : current
      );
    };

    const verifierUnsubscribers = [];
    if (hasDirectVerification && verifierUid) {
      verifierUnsubscribers.push(watchProfileFullName(
        verifierUid,
        ['admins', 'tanods'],
        name => {
          if (!active || !name) return;
          setModalVerifiedByLookup(current => current.incidentId === selectedIncidentId
            ? { ...current, name, verified: true, loading: false }
            : current
          );
        },
        () => {
          verifierProfileResolved = true;
          finishVerifierLookup();
        }
      ));
    }

    if (selectedIncidentId && modalIsIncidentReport) {
      apiService.getIncidentActivity(selectedIncidentId).then(
        logs => {
          if (!active) return;
          const statusChangeActions = new Set([
            'TANOD_VERIFY_INCIDENT',
            'TANOD_UPDATE_INCIDENT',
            'TANOD_RESOLVE_INCIDENT',
          ]);
          const verificationLog = logs
            .filter(log => statusChangeActions.has(log.action) &&
              (!log.userRole || String(log.userRole).toLowerCase() === 'tanod'))
            .sort((a, b) => {
              const dateA = toIncidentDate(a.timestamp);
              const dateB = toIncidentDate(b.timestamp);
              return (dateB?.getTime() || 0) - (dateA?.getTime() || 0);
            })[0];
          const loggedVerifierName = cleanDisplayName(verificationLog?.userName);
          activityLogResolved = true;

          if (loggedVerifierName) {
            setModalVerifiedByLookup({
              incidentId: selectedIncidentId,
              name: loggedVerifierName,
              loading: false,
              verified: true,
            });
            return;
          }

          if (hasDirectVerification) {
            setModalVerifiedByLookup(current => current.incidentId === selectedIncidentId
              ? {
                ...current,
                name: current.name || directVerifierName,
                loading: !current.name && !directVerifierName && !verifierProfileResolved,
                verified: true,
              }
              : current
            );
          } else {
            setModalVerifiedByLookup({
              incidentId: selectedIncidentId,
              name: '',
              loading: false,
              verified: false,
            });
          }
          finishVerifierLookup();
        },
        () => {
          if (!active) return;
          activityLogResolved = true;
          if (!hasDirectVerification) {
            setModalVerifiedByLookup({
              incidentId: selectedIncidentId,
              name: '',
              loading: false,
              verified: false,
            });
          }
          finishVerifierLookup();
        }
      );
    } else {
      activityLogResolved = true;
      finishVerifierLookup();
    }

    return () => {
      active = false;
      reporterUnsubscribers.forEach(unsubscribe => unsubscribe());
      verifierUnsubscribers.forEach(unsubscribe => unsubscribe());
    };
  }, [detailModal, modalHasReporterMetadata, modalIncidentSource, modalIsIncidentReport,
    modalReporterId, modalReporterRole, modalReporterStoredName, selectedIncidentId]);

  // Listen for confirmed location from iframe map picker
  useEffect(() => {
    const handler = (e) => {
      if (e.data && e.data.type === 'locationConfirmed') {
        const { lat, lng, name } = e.data.payload;
        const locationName = name || `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
        setFormData(prev => ({ ...prev, latitude: lat.toFixed(6), longitude: lng.toFixed(6), location: locationName }));
        setPickedName(locationName);
        setShowMapModal(false);
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      const [activeCrimesData, archivedCrimesData, solvedCrimesData] = await Promise.all([
        apiService.getCrimes(barangayFilter),
        apiService.getArchivedCrimes(barangayFilter),
        apiService.getSolvedCrimes(barangayFilter),
      ]);
      setCrimes(activeCrimesData);
      setArchivedCrimes(archivedCrimesData);
      setSolvedCrimes(solvedCrimesData);
    } catch (error) {
      console.error('Failed to fetch data:', error);
    } finally {
      setLoading(false);
    }
  }, [barangayFilter]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const adminId = admin?.id;
  useEffect(() => {
    const requestId = restoreCrimeSave(adminId);
    if (!requestId) return;
    setQueuedCrimeSave({ requestId, uid: adminId });
    setSaveNotice('Resuming incident save…');
  }, [adminId]);

  const completeCrimeSave = useCallback((savedId) => {
    const submission = pendingCrimeSave.current;
    if (submission?.uid === adminId) {
      const { id, record } = submission;
      logActivity(id ? ACTIONS.UPDATE_INCIDENT : ACTIONS.CREATE_INCIDENT,
        `${id ? 'Incident updated' : 'New incident created'}: ${record.crimeType} at ${record.location}`, {
          relatedId: savedId,
          newValue: { crimeType: record.crimeType, location: record.location, status: record.status },
        });
    }
    rememberCrimeSave(adminId, null);
    pendingCrimeSave.current = null;
    setQueuedCrimeSave(null);
    setSaveNotice('Incident saved.');
    setFormSaveError('');
    setShowForm(false);
    setEditingId(null);
    setFormData(newIncidentForm());
    setOtherCrimeType('');
    setPickedName('');
    fetchData();
  }, [adminId, fetchData]);

  useEffect(() => {
    if (!queuedCrimeSave || queuedCrimeSave.uid !== adminId) return undefined;
    const { requestId } = queuedCrimeSave;
    let alive = true;
    let unsubscribe;
    let retryTimer;
    const fail = (message, rejected) => {
      alive = false;
      const hasDraft = pendingCrimeSave.current?.requestId === requestId;
      if (rejected) pendingCrimeSave.current = null;
      rememberCrimeSave(adminId, null);
      setQueuedCrimeSave(null);
      setSaveNotice('');
      setFormSaveError(message);
      if (hasDraft) setShowForm(true);
    };
    const subscribe = () => {
      unsubscribe = watchCrimeSave(requestId, ({ state, resultId, message }) => {
        if (!alive) return;
        if (state === 'completed') {
          alive = false;
          completeCrimeSave(resultId);
        }
        if (state === 'failed') fail(message || 'The incident could not be saved.', true);
        if (state === 'pending') setSaveNotice('Incident received. You can leave this page while it saves.');
      }, error => {
        if (!alive) return;
        if (error.code === 'permission-denied' || error.code === 'unauthenticated') {
          fail('The incident save could not be confirmed. Review the report and try again.', false);
        } else {
          setSaveNotice('Reconnecting to confirm the incident save…');
          retryTimer = setTimeout(subscribe, 5000);
        }
      });
    };
    subscribe();
    return () => {
      alive = false;
      clearTimeout(retryTimer);
      unsubscribe?.();
    };
  }, [adminId, completeCrimeSave, queuedCrimeSave]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saveInFlight.current || queuedCrimeSave) return;
    saveInFlight.current = true;
    setSavingIncident(true);
    setFormSaveError('');
    setSaveNotice('');
    try {
      const { incidentStatus, ...restFormData } = formData;
      const statusToSave = incidentStatus || 'active';
      if (!editingId && !getIncidentCoordinates(formData)) throw new Error('Pick the incident location on the map first.');
      const timestamp = new Date(formData.timestamp);
      if (Number.isNaN(timestamp.getTime())) throw new Error('Enter a valid incident date and time.');
      if (editingId && isBrgyAdmin) {
        delete restFormData.latitude;
        delete restFormData.longitude;
      }
      const record = {
        ...restFormData,
        crimeType: formData.crimeType === 'Other' ? (otherCrimeType.trim() || 'Other') : formData.crimeType,
        timestamp: timestamp.toISOString(),
        status: statusToSave,
        complainant_gender: formData.complainant_gender || '',
        respondent_gender: formData.respondent_gender || '',
        involved_person_name: formData.involved_person_name || '',
        involved_person_gender: formData.involved_person_gender || '',
      };
      const signature = JSON.stringify([adminId, editingId, record]);
      if (pendingCrimeSave.current?.signature !== signature) {
        pendingCrimeSave.current = { signature, requestId: newCrimeSaveId(), uid: adminId, id: editingId, record };
      }
      const { requestId } = pendingCrimeSave.current;
      const saved = await (editingId
        ? apiService.updateCrime(editingId, record, requestId)
        : apiService.createCrime(record, requestId));
      if (saved.requestId) {
        rememberCrimeSave(adminId, saved.requestId);
        setQueuedCrimeSave({ requestId: saved.requestId, uid: adminId });
        setSaveNotice(saved.acknowledged
          ? 'Incident received. You can leave this page while it saves.'
          : 'Sending incident…');
        setShowForm(false);
      } else {
        completeCrimeSave(saved.id);
      }
    } catch (error) {
      setFormSaveError(error.message || 'The incident could not be saved. Try again.');
    } finally {
      saveInFlight.current = false;
      setSavingIncident(false);
    }
  };

  const handleArchive = async (id, reason) => {
    try {
      const trimmedReason = reason.trim();
      await apiService.archiveCrime(id, trimmedReason);
      logActivity(ACTIONS.ARCHIVE_INCIDENT, `Incident archived (ID: ${id}): ${trimmedReason}`, {
        relatedId: id,
        newValue: { status: 'archived', archiveReason: trimmedReason },
      });
      await fetchData();
    } catch (error) {
      console.error('Failed to archive crime:', error);
      throw error;
    }
  };

  const handleRestore = async (id, recordSource = 'crime') => {
    try {
      if (recordSource === 'incident') {
        await apiService.updateIncident(id, 'active', admin?.email || 'Admin');
      } else {
        await apiService.restoreCrime(id);
      }
      logActivity(ACTIONS.RESTORE_INCIDENT, `Incident restored from archive (ID: ${id})`, { relatedId: id });
      await fetchData();
    } catch (error) {
      console.error('Failed to restore crime:', error);
      if (recordSource === 'incident' && error.code === 'permission-denied') {
        const review = isBrgyAdmin
          ? await getDocFromServer(doc(db, 'incident_fabrication_cases', id)).catch(() => null)
          : null;
        const openFabricationReview = review?.data()?.state === 'confirmed';
        setIncidentResultAlert({
          type: 'error',
          id,
          action: 'restore',
          error: openFabricationReview
            ? 'This report has a confirmed fabrication decision. Open the review to see the decision and any appeal.'
            : 'The incident could not be restored. Check your account access and try again.',
          openFabricationReview,
        });
      }
    }
  };

  const handleSolve = async () => {
    if (!solveModal) return;
    if (!solveReason.trim()) return;
    try {
      setSolvingId(solveModal.id);
      if (solveModal.recordSource === 'incident') {
        await apiService.solveIncident(solveModal.id, solveReason, admin?.email || 'Admin');
      } else {
        await apiService.solveCrime(solveModal.id, solveReason);
      }
      logActivity(ACTIONS.SOLVE_INCIDENT, `Incident marked as solved (ID: ${solveModal.id}): ${solveReason}`, {
        relatedId: solveModal.id,
        newValue: { status: 'solved', solveReason },
      });
      await fetchData();
      setSolveModal(null);
      setSolveReason('');
    } catch (error) {
      console.error('Failed to solve crime:', error);
    } finally {
      setSolvingId(null);
    }
  };

  // eslint-disable-next-line no-unused-vars
  const handleUpdateIncidentStatus = async (id, newStatus) => {
    try {
      await apiService.updateIncident(id, newStatus, admin?.email || 'Admin');
      fetchData();
    } catch (error) {
      console.error('Failed to update incident:', error);
    }
  };

  const handleApproveIncident = async (incident) => {
    if (getIncidentActionStates(incident).confirmDisabled) {
      throw new Error('This incident can no longer be confirmed. Refresh the table and try again.');
    }

    // Update the existing incident in place so confirmation does not create a duplicate crime record.
    await apiService.activateIncident(incident.id, admin?.email || 'Admin');
    await logActivity(ACTIONS.APPROVE_INCIDENT, `User-reported incident moved to active (ID: ${incident.id})`, {
      relatedId: incident.id,
      newValue: { status: 'active', type: incident.type, location: incident.location },
    });

    // Reload the table so the incident appears in Active Incidents.
    await fetchData();
    setActiveTab('active');
    setCurrentPage(1);
    setSearchQuery('');
    setTimePeriod('all');
  };

  const handleArchiveIncident = async (incident, reason) => {
    if (getIncidentActionStates(incident).archiveDisabled) {
      throw new Error('This incident can no longer be archived. Refresh the table and try again.');
    }
    const { id } = incident;
    const trimmedReason = reason.trim();
    // Mark as archived so it leaves the pending or active list.
    await apiService.archiveIncident(id, trimmedReason, admin?.email || 'Admin');
    await logActivity(ACTIONS.ARCHIVE_USER_REPORT, `User-reported incident archived (ID: ${id}): ${trimmedReason}`, {
      relatedId: id,
      newValue: { status: 'archived', archiveReason: trimmedReason },
    });
    await fetchData();
  };

  const openArchiveModal = (incident) => {
    setArchiveModal({ incident, recordSource: incident._recordSource || 'crime' });
    setArchiveReason('');
    setArchiveError('');
  };

  const closeArchiveModal = () => {
    if (archivingId) return;
    setArchiveModal(null);
    setArchiveReason('');
    setArchiveError('');
  };

  const confirmArchive = async () => {
    if (!archiveModal || !archiveReason.trim() || archivingId) return;
    const { incident, recordSource } = archiveModal;
    setArchivingId(incident.id);
    setArchiveError('');
    try {
      if (recordSource === 'incident') {
        await handleArchiveIncident(incident, archiveReason);
      } else {
        await handleArchive(incident.id, archiveReason);
      }
      setArchiveModal(null);
      setArchiveReason('');
    } catch (error) {
      console.error('Failed to archive incident:', error);
      setArchiveError(error?.message || 'The incident could not be archived. Please try again.');
    } finally {
      setArchivingId(null);
    }
  };

  const closeIncidentActionModal = () => {
    if (incidentActionInFlight.current) return;
    setIncidentActionModal(null);
  };

  const confirmIncidentAction = async () => {
    const confirmation = incidentActionModal;
    if (!confirmation || incidentActionInFlight.current) return;

    const incident = incidents.find(item => item.id === confirmation.incident.id) || confirmation.incident;
    const { confirmDisabled } = getIncidentActionStates(incident);
    if (confirmDisabled) {
      setIncidentActionModal(null);
      return;
    }

    // Set the ref before the first await so rapid clicks cannot submit twice.
    incidentActionInFlight.current = true;
    setIncidentActionSaving(true);
    try {
      await handleApproveIncident(incident);
      setIncidentResultAlert({ type: 'success', id: incident.id, action: confirmation.action });
      setIncidentActionModal(null);
    } catch (error) {
      console.error(`Failed to ${confirmation.action} incident:`, error);
      setIncidentActionModal(null);
      setIncidentResultAlert({
        type: 'error',
        id: incident.id,
        action: confirmation.action,
        error: error?.message,
      });
    } finally {
      incidentActionInFlight.current = false;
      setIncidentActionSaving(false);
    }
  };

  const handleEdit = (crime) => {
    if (saveInFlight.current || queuedCrimeSave) return;
    // Solved incidents are permanently locked — cannot be edited
    if ((crime.status || 'active') === 'solved') return;
    setEditingId(crime.id);
    const displayLocation = getIncidentLocation(crime);
    const loc = displayLocation === 'Location unavailable' ? '' : displayLocation;
    // Support both `crime_type` (backend/Firestore) and `crimeType` (admin-created records)
    const rawType = crime.crime_type || crime.crimeType || crime.type || 'Theft';
    const isStandardType = INCIDENT_TYPES.some(t => t.value.toLowerCase() === rawType.toLowerCase());
    const normalizedType = isStandardType
      ? INCIDENT_TYPES.find(t => t.value.toLowerCase() === rawType.toLowerCase()).value
      : 'Other';
    setFormData({
      latitude: crime.latitude ?? crime.lat ?? '',
      longitude: crime.longitude ?? crime.lng ?? '',
      location: loc,
      crimeType: normalizedType,
      timestamp: (toIncidentDate(crime.timestamp) || toIncidentDate(crime.createdAt) || new Date()).toISOString().slice(0, 16),
      complainant: crime.complainant || '',
      complainant_gender: crime.complainant_gender || '',
      respondent: crime.respondent || '',
      respondent_gender: crime.respondent_gender || '',
      involved_person_name: crime.involved_person_name || '',
      involved_person_gender: crime.involved_person_gender || '',
      description: crime.description || '',
      incidentStatus: crime.status || 'active',
    });
    // If it was a custom type (not in the standard list), pre-fill the Other field
    if (!isStandardType) setOtherCrimeType(rawType);
    else setOtherCrimeType('');
    setPickedName(loc);
    setShowForm(true);
  };

  if (loading) return (
    <div className="p-8 flex justify-center items-center h-full">
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-500"></div>
    </div>
  );

  const getBaseList = () => {
    if (activeTab === 'incidents') return filteredIncidents;
    if (activeTab === 'active') {
      return [
        ...filteredCrimes.map(crime => ({ ...crime, _recordSource: 'crime' })),
        ...filteredActiveReports.map(incident => ({ ...incident, _recordSource: 'incident' })),
      ].sort((a, b) => (toIncidentDate(b.timestamp)?.getTime() || 0) - (toIncidentDate(a.timestamp)?.getTime() || 0));
    }
    if (activeTab === 'solved') return filteredSolved;
    if (activeTab === 'archived') return filteredArchived;
    return [];
  };
  const currentList = filterBySearch(getBaseList(), searchQuery);
  const totalPages = Math.max(1, Math.ceil(currentList.length / PAGE_SIZE));
  const pagedItems = currentList.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  // Helper: get raw count for each tab ignoring time filter, for tab badges
  const tabCounts = {
    active: crimes.length + incidents.filter(isAdminActiveIncident).length,
    archived: archivedCrimes.length + incidents.filter(isAdminArchivedIncident).length,
    incidents: incidents.filter(incident => !isProcessedAdminIncident(incident)).length,
    solved: solvedCrimes.length + incidents.filter(isAdminSolvedIncident).length,
  };

  const modalProfileName = modalReporterLookup.reporterId === modalReporterId
    ? modalReporterLookup.name
    : '';
  const modalComplainantName = modalProfileName || modalReporterStoredName ||
    (!modalHasReporterMetadata ? cleanDisplayName(detailModal?.complainant) : '');
  const modalReporterIsLoading = Boolean(modalReporterId && modalReporterId !== 'unknown' &&
    (modalReporterLookup.reporterId !== modalReporterId || modalReporterLookup.loading));
  const modalIsTanodReport = String(modalReporterRole).toLowerCase() === 'tanod' || modalIncidentSource === 'tanod-app';
  const modalTanodReporterName = modalProfileName ||
    cleanDisplayName(getReporterOrReviewerName(detailModal || {})) ||
    cleanDisplayName(detailModal?.statusChangedBy);
  const modalVerifiedText = modalIsTanodReport
    ? modalReporterIsLoading ? 'Loading…' : modalTanodReporterName || 'Name unavailable'
    : modalVerifiedByLookup.incidentId !== selectedIncidentId || modalVerifiedByLookup.loading
      ? 'Loading…'
      : modalVerifiedByLookup.verified
        ? modalVerifiedByLookup.name || 'Name unavailable'
        : 'Not yet verified';

  return (
    <div className="p-8">
      <div className="flex justify-between items-center mb-4">
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white tracking-tight">Incident <span className="text-primary-600 dark:text-primary-500 font-light">Management</span></h1>
        {activeTab !== 'incidents' && activeTab !== 'solved' && (
          <button
            disabled={savingIncident || Boolean(queuedCrimeSave)}
            onClick={() => {
              setFormSaveError('');
              setShowForm(!showForm);
            }}
            className="bg-primary-50 dark:bg-primary-600/20 text-primary-700 dark:text-primary-400 border border-primary-200 dark:border-primary-500/30 px-5 py-2.5 rounded-xl flex items-center hover:bg-primary-500 hover:text-white transition-all shadow-[0_0_15px_rgba(59,130,246,0.1)] dark:shadow-[0_0_15px_rgba(59,130,246,0.15)] group disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <Plus size={20} className="mr-2 group-hover:rotate-90 transition-transform duration-300" />
            Add Report
          </button>
        )}
      </div>

      {saveNotice && (
        <p role="status" className="mb-4 rounded-xl bg-primary-50 px-4 py-3 text-sm text-primary-700 dark:bg-primary-500/10 dark:text-primary-300">
          {saveNotice}
        </p>
      )}
      {!showForm && formSaveError && (
        <p role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
          {formSaveError}
        </p>
      )}

      {/* ── Time-period filter bar ─────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <div className="flex items-center bg-slate-100 dark:bg-white/5 p-1 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm gap-1">
          {TIME_PERIODS.map(p => {
            // Show count per period for non-all
            const rawList = activeTab === 'active'
              ? [...crimes, ...incidents.filter(isAdminActiveIncident)]
              : activeTab === 'archived'
                ? [...archivedCrimes, ...incidents.filter(isAdminArchivedIncident)]
                : activeTab === 'solved'
                  ? [...solvedCrimes, ...incidents.filter(isAdminSolvedIncident)]
                  : incidents.filter(incident => !isProcessedAdminIncident(incident));
            const count = p.key === 'all' ? rawList.length : rawList.filter(c => c.timestamp && getTimePeriod(c.timestamp, boundaries) === p.key).length;
            return (
              <button
                key={p.key}
                onClick={() => { setTimePeriod(p.key); setCurrentPage(1); }}
                title={p.hint || ''}
                className={`px-3 py-1.5 rounded-xl text-sm font-medium transition-all duration-200 flex items-center gap-1.5 ${timePeriod === p.key
                  ? 'bg-primary-500 text-white shadow-[0_2px_8px_rgba(59,130,246,0.35)]'
                  : 'text-slate-500 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
              >
                <span>{p.icon}</span>
                <span>{p.label}</span>
                <span className={`text-xs font-bold px-1.5 py-0.5 rounded-lg ${timePeriod === p.key ? 'bg-white/25' : 'bg-slate-200 dark:bg-white/10'
                  }`}>{count}</span>
              </button>
            );
          })}
        </div>

        {/* ⚙️ Configurable boundaries toggle */}
        {isSuperAdmin && (
          <button
            onClick={() => setShowBoundarySettings(s => !s)}
            title="Configure time boundaries"
            className={`w-9 h-9 rounded-xl border flex items-center justify-center text-base transition-all ${showBoundarySettings
              ? 'bg-primary-500/10 border-primary-400 text-primary-600 dark:text-primary-400'
              : 'bg-slate-100 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
              }`}
          >⚙️</button>
        )}
      </div>

      {directError && <p role="alert" className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">{directError}</p>}

      {/* ── Boundary settings panel ──────────────────────────────────────────── */}
      {isSuperAdmin && showBoundarySettings && (
        <div className="glass-card p-5 mb-6 border border-primary-200 dark:border-primary-500/30">
          <h3 className="text-sm font-bold text-slate-700 dark:text-white mb-4 uppercase tracking-wider">
            ⚙️ Customize Day &amp; Night Hours
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Day block */}
            <div className="bg-amber-50/60 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 rounded-2xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <span className="text-lg">☀️</span>
                <span className="text-sm font-bold text-amber-700 dark:text-amber-300 uppercase tracking-wider">Day</span>
                <span className="ml-auto text-xs text-amber-600 dark:text-amber-400 font-mono bg-amber-100 dark:bg-amber-500/20 px-2 py-0.5 rounded-lg">
                  {formatScheduleTime(boundaries.morningStart)} – {formatScheduleTime(boundaries.morningEnd)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { field: 'morningStart', label: 'Starts at' },
                  { field: 'morningEnd', label: 'Ends at' },
                ].map(({ field, label }) => (
                  <div key={field}>
                    <label className="block text-amber-600 dark:text-amber-400 text-xs font-semibold mb-1.5 uppercase tracking-wider">{label}</label>
                    <div className="flex items-center gap-2">
                      <ScheduleTimeInput
                        value={boundaries[field]}
                        aria-label={`Day ${label.toLowerCase()}`}
                        onCommit={time => changeBoundary(field, time)}
                        className="w-full min-w-0 px-2 py-1.5 text-sm bg-white dark:bg-dark-900/70 border border-amber-300 dark:border-amber-500/30 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Night block */}
            <div className="bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/20 rounded-2xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <span className="text-lg">🌙</span>
                <span className="text-sm font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider">Night</span>
                <span className="ml-auto text-xs text-indigo-600 dark:text-indigo-400 font-mono bg-indigo-100 dark:bg-indigo-500/20 px-2 py-0.5 rounded-lg">
                  {formatScheduleTime(boundaries.nightStart)} – {formatScheduleTime(boundaries.nightEnd)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { field: 'nightStart', label: 'Starts at' },
                  { field: 'nightEnd', label: 'Ends at' },
                ].map(({ field, label }) => (
                  <div key={field}>
                    <label className="block text-indigo-600 dark:text-indigo-400 text-xs font-semibold mb-1.5 uppercase tracking-wider">{label}</label>
                    <div className="flex items-center gap-2">
                      <ScheduleTimeInput
                        value={boundaries[field]}
                        aria-label={`Night ${label.toLowerCase()}`}
                        onCommit={time => changeBoundary(field, time)}
                        className="w-full min-w-0 px-2 py-1.5 text-sm bg-white dark:bg-dark-900/70 border border-indigo-300 dark:border-indigo-500/30 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-400 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-3 h-2 rounded-full bg-gradient-to-r from-indigo-400 via-violet-500 to-indigo-400 opacity-60" />
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Schedule times use Bacolod local time.</p>
        </div>
      )}

      {/* Form - Only show for crimes tab */}
      {showForm && activeTab !== 'incidents' && activeTab !== 'solved' && (
        <div className="glass-card p-6 mb-8 border-t-4 border-t-primary-500">
          <h2 className="text-xl font-bold mb-6 text-slate-900 dark:text-white">{editingId ? 'Edit Incident Report' : 'Add New Incident Report'}</h2>
          <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <fieldset className="contents" disabled={savingIncident || queuedCrimeSave}>

            {/* ── Map Location Picker (replaces plain lat/lng inputs) ── */}
            <div className="md:col-span-2">
              <label className="block text-slate-600 dark:text-gray-400 text-sm font-medium mb-2 uppercase tracking-wider">Incident Location</label>
              <button
                type="button"
                onClick={() => setShowMapModal(true)}
                disabled={Boolean(editingId && isBrgyAdmin)}
                className={`w-full flex items-center gap-4 px-5 py-4 rounded-2xl border-2 transition-all text-left
                  ${formData.latitude
                    ? 'border-primary-500 bg-primary-50 dark:bg-primary-600/10'
                    : 'border-dashed border-slate-300 dark:border-white/15 bg-white/30 dark:bg-white/5 hover:border-primary-400'
                  }`}
              >
                <div className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${formData.latitude ? 'bg-primary-500' : 'bg-slate-100 dark:bg-white/10'
                  }`}>
                  <MapPin size={22} className={formData.latitude ? 'text-white' : 'text-slate-400 dark:text-slate-500'} />
                </div>
                <div className="flex-1 min-w-0">
                  {formData.latitude ? (
                    <>
                      <p className="text-sm font-700 text-slate-900 dark:text-white font-semibold truncate">{pickedName || 'Custom Pin'}</p>
                      <div className="flex gap-4 mt-1">
                        <span className="text-xs font-mono bg-primary-100 dark:bg-primary-500/20 text-primary-700 dark:text-primary-300 px-2 py-0.5 rounded-lg">
                          LAT {formData.latitude}
                        </span>
                        <span className="text-xs font-mono bg-primary-100 dark:bg-primary-500/20 text-primary-700 dark:text-primary-300 px-2 py-0.5 rounded-lg">
                          LNG {formData.longitude}
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-medium text-primary-600 dark:text-primary-400">Click to pick location on map</p>
                      <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">Search, tap, or use GPS to select</p>
                    </>
                  )}
                </div>
                <span className="text-xs text-primary-500 font-semibold flex-shrink-0">
                  {editingId && isBrgyAdmin ? 'Verified location' : (formData.latitude ? 'Change' : 'Select') + ' →'}
                </span>
              </button>
              {/* Hidden required inputs to carry values into form submission */}
              <input type="hidden" name="latitude" value={formData.latitude} required />
              <input type="hidden" name="longitude" value={formData.longitude} required />
            </div>
            <div>
              <label className="block text-slate-600 dark:text-gray-400 text-sm font-medium mb-2 uppercase tracking-wider">Incident Type</label>
              <select
                value={formData.crimeType}
                onChange={(e) => setFormData({ ...formData, crimeType: e.target.value })}
                className="w-full px-4 py-3 bg-white/50 dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 text-slate-900 dark:text-white transition-all dark:[&>option]:bg-dark-800"
              >
                {INCIDENT_TYPES.map(t => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>

            {/* Custom type field when Other is selected */}
            {formData.crimeType === 'Other' && (
              <div>
                <label className="block text-slate-600 dark:text-gray-400 text-sm font-medium mb-2 uppercase tracking-wider">Specify Type</label>
                <input
                  type="text"
                  placeholder="e.g. Flooding, Fire, Lost Item..."
                  value={otherCrimeType}
                  onChange={(e) => setOtherCrimeType(e.target.value)}
                  className="w-full px-4 py-3 bg-white/50 dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 text-slate-900 dark:text-white transition-all"
                  required
                />
              </div>
            )}
            <div>
              <label className="block text-slate-600 dark:text-gray-400 text-sm font-medium mb-2 uppercase tracking-wider">Date & Time</label>
              <input
                type="datetime-local"
                value={formData.timestamp}
                onChange={(e) => setFormData({ ...formData, timestamp: e.target.value })}
                className="w-full px-4 py-3 bg-white/50 dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 text-slate-900 dark:text-white transition-all dark:[color-scheme:dark]"
                required
              />
            </div>
            {/* ── Complainant & Respondent fields ── */}
            <div>
              <label className="block text-slate-600 dark:text-gray-400 text-sm font-medium mb-2 uppercase tracking-wider">Complainant</label>
              <input
                type="text"
                placeholder="Name of the complainant…"
                value={formData.complainant}
                onChange={(e) => setFormData({ ...formData, complainant: e.target.value })}
                className="w-full px-4 py-3 bg-white/50 dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 text-slate-900 dark:text-white transition-all"
              />
              <label className="block text-slate-600 dark:text-gray-400 text-sm font-medium mt-3 mb-2 uppercase tracking-wider">Gender</label>
              <select
                value={formData.complainant_gender}
                onChange={(e) => setFormData({ ...formData, complainant_gender: e.target.value })}
                className="w-full px-4 py-3 bg-white/50 dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 text-slate-900 dark:text-white transition-all dark:[&>option]:bg-dark-800"
              >
                <option value="">Select Gender of the Complainant</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-600 dark:text-gray-400 text-sm font-medium mb-2 uppercase tracking-wider">Respondent</label>
              <input
                type="text"
                placeholder="Name of the respondent…"
                value={formData.respondent}
                onChange={(e) => setFormData({ ...formData, respondent: e.target.value })}
                className="w-full px-4 py-3 bg-white/50 dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 text-slate-900 dark:text-white transition-all"
              />
              <label className="block text-slate-600 dark:text-gray-400 text-sm font-medium mt-3 mb-2 uppercase tracking-wider">Gender</label>
              <select
                value={formData.respondent_gender}
                onChange={(e) => setFormData({ ...formData, respondent_gender: e.target.value })}
                className="w-full px-4 py-3 bg-white/50 dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 text-slate-900 dark:text-white transition-all dark:[&>option]:bg-dark-800"
              >
                <option value="">Select Gender of the Repondent</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
              </select>
            </div>
            {/* ── Involved Person (optional) ── */}
            <div className="md:col-span-2">
              <label className="block text-slate-600 dark:text-gray-400 text-sm font-medium mb-2 uppercase tracking-wider">
                Involved Person <span className="normal-case text-xs text-slate-400 dark:text-gray-500 font-normal ml-1">(Optional)</span>
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <input
                    type="text"
                    placeholder="Name of the involved person…"
                    value={formData.involved_person_name}
                    onChange={(e) => setFormData({ ...formData, involved_person_name: e.target.value })}
                    className="w-full px-4 py-3 bg-white/50 dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 text-slate-900 dark:text-white transition-all"
                  />
                </div>
                <div>
                  <select
                    value={formData.involved_person_gender}
                    onChange={(e) => setFormData({ ...formData, involved_person_gender: e.target.value })}
                    className="w-full px-4 py-3 bg-white/50 dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 text-slate-900 dark:text-white transition-all dark:[&>option]:bg-dark-800"
                  >
                    <option value="">Select Gender of the involved Person</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                  </select>
                </div>
              </div>
            </div>
            {/* ── Incident Description ── */}
            <div className="md:col-span-2">
              <label className="block text-slate-600 dark:text-gray-400 text-sm font-medium mb-2 uppercase tracking-wider">Incident Description</label>
              <textarea
                rows={5}
                placeholder="Describe what happened, including the events, circumstances, and other important details…"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                className="w-full px-4 py-3 bg-white/50 dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 text-slate-900 dark:text-white transition-all resize-y leading-relaxed"
              />
            </div>
            {/* ── Status field ── */}
            <div>
              <label className="block text-slate-600 dark:text-gray-400 text-sm font-medium mb-2 uppercase tracking-wider">Status</label>
              <select
                value={formData.incidentStatus || 'active'}
                onChange={(e) => setFormData({ ...formData, incidentStatus: e.target.value })}
                className="w-full px-4 py-3 bg-white/50 dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 text-slate-900 dark:text-white transition-all dark:[&>option]:bg-dark-800"
              >
                <option value="active">Active</option>
                <option value="solved">Solved</option>
              </select>
            </div>
            </fieldset>
            {formSaveError && <p role="alert" className="md:col-span-2 text-sm text-red-700 dark:text-red-300">{formSaveError}</p>}
            <div className="md:col-span-2 flex gap-4 mt-2">
              <button type="submit" disabled={savingIncident || Boolean(queuedCrimeSave)} className="flex-1 bg-gradient-to-r from-primary-600 to-primary-500 text-white font-medium py-3 rounded-xl hover:from-primary-500 hover:to-primary-400 transition-all shadow-lg focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 dark:focus:ring-offset-dark-900 disabled:opacity-60">
                {savingIncident ? 'Saving incident…' : editingId ? 'Update Incident' : 'Add Incident'}
              </button>
              <button
                type="button"
                disabled={savingIncident}
                onClick={() => {
                  setShowForm(false);
                  setEditingId(null);
                  setOtherCrimeType('');
                  setFormSaveError('');
                }}
                className="flex-1 bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-white font-medium py-3 rounded-xl hover:bg-slate-200 dark:hover:bg-white/10 transition-all"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── Map Picker Modal ── */}
      {showMapModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl overflow-hidden flex flex-col" style={{ width: 'min(800px,95vw)', height: 'min(620px,90vh)' }}>
            {/* Modal header */}
            <div className="flex items-center justify-between px-6 py-4 bg-gradient-to-r from-primary-600 to-primary-500 flex-shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-white/20 rounded-xl flex items-center justify-center">
                  <MapPin size={16} className="text-white" />
                </div>
                <div>
                  <h3 className="text-white font-bold text-lg leading-none">Pick Incident Location</h3>
                  <p className="text-white/80 text-xs mt-0.5">
                    Search or tap the map{pickerBoundary && ` · ${pickerBoundary.properties.name} boundary in blue`}
                  </p>
                  {barangayFilter && !boundaryLoading && !pickerBoundary && (
                    <p role="status" className="text-white/80 text-xs">Assigned barangay boundary unavailable.</p>
                  )}
                </div>
              </div>
              <button
                onClick={() => setShowMapModal(false)}
                className="w-9 h-9 bg-white/20 hover:bg-white/30 rounded-xl flex items-center justify-center transition-colors"
              >
                <X size={18} className="text-white" />
              </button>
            </div>
            {/* Iframe map */}
            {boundaryLoading ? (
              <p role="status" className="flex flex-1 items-center justify-center text-sm text-slate-600 dark:text-slate-300">
                Loading the barangay boundary…
              </p>
            ) : (
              <iframe
                ref={iframeRef}
                title="location-picker"
                srcDoc={pickerHtml}
                className="flex-1 w-full border-0"
                allow="geolocation"
              />
            )}
          </div>
        </div>
      )}

      {/* ── Search Bar ── */}
      <div className="mb-5">
        <div className="relative max-w-xl">
          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 dark:text-gray-500 pointer-events-none text-lg">🔍</span>
          <input
            type="text"
            placeholder="Search incidents by ID, type, location, complainant, respondent, date, or status…"
            value={searchQuery}
            onChange={e => { setSearchQuery(e.target.value); setCurrentPage(1); }}
            className="w-full pl-11 pr-4 py-3 bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-2xl text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all shadow-sm"
          />
          {searchQuery && (
            <button
              onClick={() => { setSearchQuery(''); setCurrentPage(1); }}
              className="absolute right-3 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-full bg-slate-200 dark:bg-white/10 text-slate-500 dark:text-gray-400 hover:bg-slate-300 dark:hover:bg-white/20 transition-colors text-xs font-bold"
            >✕</button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap mb-6 bg-slate-100 dark:bg-white/5 p-1 rounded-2xl w-fit border border-slate-200 dark:border-white/10 shadow-lg gap-0.5">
        <button
          onClick={() => { setActiveTab('active'); setCurrentPage(1); }}
          className={`px-5 py-2.5 rounded-xl font-medium transition-all duration-300 text-sm ${activeTab === 'active' ? 'bg-primary-500 text-white shadow-[0_4px_12px_rgba(59,130,246,0.3)]' : 'text-slate-500 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white'}`}
        >
          Active Incidents ({tabCounts.active})
        </button>
        <button
          onClick={() => { setActiveTab('archived'); setCurrentPage(1); }}
          className={`px-5 py-2.5 rounded-xl font-medium transition-all duration-300 text-sm ${activeTab === 'archived' ? 'bg-primary-500 text-white shadow-[0_4px_12px_rgba(59,130,246,0.3)]' : 'text-slate-500 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white'}`}
        >
          Archived ({tabCounts.archived})
        </button>
        <button
          onClick={() => { setActiveTab('incidents'); setCurrentPage(1); }}
          className={`px-5 py-2.5 rounded-xl font-medium transition-all duration-300 text-sm ${activeTab === 'incidents' ? 'bg-primary-500 text-white shadow-[0_4px_12px_rgba(59,130,246,0.3)]' : 'text-slate-500 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white'}`}
        >
          User Reports ({tabCounts.incidents})
        </button>
        <button
          onClick={() => { setActiveTab('solved'); setCurrentPage(1); }}
          className={`px-5 py-2.5 rounded-xl font-medium transition-all duration-300 text-sm ${activeTab === 'solved' ? 'bg-blue-500 text-white shadow-[0_4px_12px_rgba(59,130,246,0.3)]' : 'text-slate-500 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white'}`}
        >
          Solved ({tabCounts.solved})
        </button>
      </div>

      {/* Crime/Incident Table */}
      <div className="glass-card overflow-hidden">
        {activeTab === 'solved' ? (
          // ── Solved Incidents Table (View Only) ──
          <div className="overflow-x-auto">
            <div className="flex items-center gap-2 px-5 py-3 bg-blue-500/5 border-b border-blue-200 dark:border-blue-500/20">
              <svg className="w-4 h-4 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
              <span className="text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">Solved incidents are permanently locked — View Only</span>
            </div>
            <table className="w-full">
              <thead className="bg-slate-50/50 dark:bg-white/[0.02]">
                <tr className="border-b border-slate-200 dark:border-white/10 text-slate-500 dark:text-gray-400 text-sm tracking-wider uppercase">
                  <th className="text-left p-4 font-medium">ID</th>
                  <th className="text-left p-4 font-medium">Type</th>
                  <th className="text-left p-4 font-medium">Location</th>
                  <th className="text-left p-4 font-medium">Date & Time</th>
                  <th className="text-left p-4 font-medium">Status</th>
                  <th className="text-left p-4 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-white/5">
                {pagedItems.map((crime) => (
                  <tr key={crime.id} className="hover:bg-blue-50/20 dark:hover:bg-blue-500/[0.03] transition-colors">
                    <td className="p-4 text-sm font-medium">
                      <button
                        onClick={() => setDetailModal(crime)}
                        className="text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 font-semibold underline underline-offset-2 decoration-primary-400/40 hover:decoration-primary-500 transition-all cursor-pointer"
                        title="View incident details"
                      >
                        {crime.id.substring(0, 8)}
                      </button>
                    </td>
                    <td className="p-4 text-sm">
                      {(() => {
                        const rawType = crime.crime_type || crime.crimeType || crime.type;
                        const { label, cls } = getTypeBadge(rawType);
                        return <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${cls}`}>{label}</span>;
                      })()}
                    </td>
                    <td className="p-4 text-sm text-slate-600 dark:text-gray-400 max-w-xs">
                      <span className="truncate block" title={getIncidentLocation(crime)}>{getIncidentLocation(crime)}</span>
                    </td>
                    <td className="p-4 text-sm text-slate-600 dark:text-gray-400">{crime.timestamp ? new Date(crime.timestamp).toLocaleString() : '—'}</td>
                    <td className="p-4">
                      <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${getStatusBadge('solved')}`}>Solved</span>
                    </td>
                    <td className="p-4">
                      <button
                        onClick={() => setDetailModal(crime)}
                        className="p-2 bg-blue-500/10 text-blue-400 rounded-lg hover:bg-blue-500/20 transition-colors flex items-center gap-1.5"
                        title="View details"
                      >
                        <Eye size={15} />
                        <span className="text-xs font-medium">View</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : activeTab !== 'incidents' ? (
          // ── Active / Archived Crime Table ──
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50/50 dark:bg-white/[0.02]">
                <tr className="border-b border-slate-200 dark:border-white/10 text-slate-500 dark:text-gray-400 text-sm tracking-wider uppercase">
                  <th className="text-left p-4 font-medium">ID</th>
                  <th className="text-left p-4 font-medium">Type</th>
                  <th className="text-left p-4 font-medium">Location</th>
                  <th className="text-left p-4 font-medium">Date & Time</th>
                  <th className="text-left p-4 font-medium">Status</th>
                  <th className="text-left p-4 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-white/5">
                {pagedItems.map((crime) => {
                  const isSolved = (crime.status || 'active').toLowerCase() === 'solved';
                  return (
                    <tr key={`${crime._recordSource || 'crime'}-${crime.id}`} className="hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors group">
                      <td className="p-4 text-sm font-medium">
                        <button
                          onClick={() => setDetailModal(crime)}
                          className="text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 font-semibold underline underline-offset-2 decoration-primary-400/40 hover:decoration-primary-500 transition-all cursor-pointer"
                          title="View incident details"
                        >
                          {crime.id.substring(0, 8)}
                        </button>
                      </td>
                      <td className="p-4 text-sm">
                        {(() => {
                          const rawType = crime.crime_type || crime.crimeType || crime.type;
                          const { label, cls } = getTypeBadge(rawType);
                          return <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${cls}`}>{label}</span>;
                        })()}
                      </td>
                      <td className="p-4 text-sm text-slate-600 dark:text-gray-400 max-w-xs">
                        <span className="truncate block" title={getIncidentLocation(crime)}>{getIncidentLocation(crime)}</span>
                      </td>
                      <td className="p-4 text-sm text-slate-600 dark:text-gray-400">{crime.timestamp ? new Date(crime.timestamp).toLocaleString() : '—'}</td>
                      <td className="p-4">
                        <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${getStatusBadge(crime.status || 'active')}`}>
                          {(crime.status || 'active').charAt(0).toUpperCase() + (crime.status || 'active').slice(1)}
                        </span>
                      </td>
                      <td className="p-4 flex gap-3">
                        {activeTab === 'active' && !isSolved ? (
                          <>
                            <button
                              onClick={() => setSolveModal({ id: crime.id, name: getIncidentLocation(crime), recordSource: crime._recordSource || 'crime' })}
                              className="p-2 bg-blue-500/10 text-blue-400 rounded-lg hover:bg-blue-500/20 transition-colors"
                              title="Mark as Solved"
                            >
                              <CheckSquare size={16} />
                            </button>
                            <button
                              onClick={() => openArchiveModal(crime)}
                              className="p-2 bg-slate-500/10 text-slate-700 dark:text-gray-300 rounded-lg hover:bg-slate-500/20 transition-colors"
                              title="Archive"
                            >
                              <Archive size={16} />
                            </button>
                          </>
                        ) : activeTab === 'archived' ? (
                          <button
                            onClick={() => handleRestore(crime.id, crime._recordSource || 'crime')}
                            className="p-2 bg-emerald-500/10 text-emerald-400 rounded-lg hover:bg-emerald-500/20 transition-colors"
                            title="Restore"
                          >
                            <RotateCcw size={16} />
                          </button>
                        ) : (
                          <button
                            onClick={() => setDetailModal(crime)}
                            className="p-2 bg-blue-500/10 text-blue-400 rounded-lg hover:bg-blue-500/20 transition-colors"
                            title="View details"
                          >
                            <Eye size={15} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          // ── User Reports (Incidents) Table ──
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50/50 dark:bg-white/[0.02]">
                <tr className="border-b border-slate-200 dark:border-white/10 text-slate-500 dark:text-gray-400 text-sm tracking-wider uppercase">
                  <th className="text-left p-4 font-medium">ID</th>
                  <th className="text-left p-4 font-medium">Type</th>
                  <th className="text-left p-4 font-medium">Location</th>
                  <th className="text-left p-4 font-medium">Date &amp; Time</th>
                  <th className="text-left p-4 font-medium">Reporter or Reviewer</th>
                  <th className="text-left p-4 font-medium">Status</th>
                  <th className="text-left p-4 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-white/5">
                {pagedItems.map((incident) => (
                  <tr key={incident.id} id={"incident-row-" + incident.id} className={"hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-all group " + (highlightId === incident.id ? "ring-2 ring-inset ring-primary-500 bg-primary-50/40 dark:bg-primary-500/10" : "")}>
                    <td className="p-4 text-sm font-medium">
                      <button
                        onClick={() => setDetailModal(incident)}
                        className="text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 font-semibold underline underline-offset-2 decoration-primary-400/40 hover:decoration-primary-500 transition-all cursor-pointer font-mono"
                        title="View incident details"
                      >
                        {incident.id.substring(0, 8)}
                      </button>
                    </td>
                    <td className="p-4 text-sm">
                      {(() => {
                        const { label, cls } = getTypeBadge(incident.type);
                        return (
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${cls}`}>
                            <AlertCircle size={12} />{label}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="p-4 text-sm text-slate-600 dark:text-gray-400 max-w-xs">
                      {getIncidentLocation(incident)
                        ? <span className="truncate block" title={getIncidentLocation(incident)}>{getIncidentLocation(incident)}</span>
                        : <span className="text-slate-400 text-xs">—</span>}
                    </td>
                    <td className="p-4 text-sm text-slate-600 dark:text-gray-400 whitespace-nowrap">{incident.timestamp ? new Date(incident.timestamp).toLocaleString() : '—'}</td>
                    <td className="p-4 text-sm">
                      {(() => {
                        const name = getReporterOrReviewerName(incident);
                        if (!name) return null;
                        return (
                          <div className="flex items-center gap-2">
                            <div className="w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 bg-emerald-100 dark:bg-emerald-500/20">
                              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                                {name.charAt(0).toUpperCase()}
                              </span>
                            </div>
                            <div className="min-w-0">
                              <span className="text-slate-700 dark:text-gray-300 font-medium truncate block max-w-[120px]" title={name}>
                                {name}
                              </span>
                              <span className="text-[10px] font-semibold text-emerald-500 dark:text-emerald-400">
                                Changed status
                              </span>
                            </div>
                          </div>
                        );
                      })()}
                    </td>
                    <td className="p-4">
                      {(() => {
                        const st = (incident.status || 'pending').toLowerCase();
                        const badgeCls =
                          st === 'verify' || st === 'verified' || st === 'approved'
                            ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/20'
                            : st === 'duplicated' || st === 'fabricated'
                            ? 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/20'
                            : st === 'under_review'
                            ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/20'
                            : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/20';
                        return (
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${badgeCls}`}>
                            {st === 'verify' ? 'Verified' : st.charAt(0).toUpperCase() + st.slice(1).replace('_', ' ')}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="p-4 flex gap-2">
                      {(() => {
                        const { confirmDisabled, archiveDisabled } = getIncidentActionStates(incident);
                        const disabledClasses = 'bg-slate-200/70 dark:bg-gray-700/50 text-slate-400 dark:text-gray-500 opacity-60 cursor-not-allowed';
                        return (
                          <>
                            {isBrgyAdmin && getIncidentStatus(incident) === 'fabricated' ? (
                              <Link
                                to={`/fabricated-reports?reportId=${encodeURIComponent(incident.id)}`}
                                className="p-2 rounded-lg transition-colors flex items-center gap-1.5 bg-primary-500/10 text-primary-700 hover:bg-primary-500/20 dark:text-primary-300"
                              >
                                <CheckSquare size={15} />
                                <span className="text-xs font-medium">Review Fabrication</span>
                              </Link>
                            ) : (
                              <button
                                onClick={() => setIncidentActionModal({ action: 'confirm', incident })}
                                disabled={confirmDisabled}
                                className={`p-2 rounded-lg transition-colors flex items-center gap-1.5 ${confirmDisabled ? disabledClasses : 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'}`}
                                title="Confirm and move to Active Incidents"
                              >
                                <CheckCircle size={15} />
                                <span className="text-xs font-medium">Confirmed</span>
                              </button>
                            )}
                            <button
                              onClick={() => openArchiveModal({ ...incident, _recordSource: 'incident' })}
                              disabled={archiveDisabled}
                              className={`p-2 rounded-lg transition-colors flex items-center gap-1.5 ${archiveDisabled ? disabledClasses : 'bg-slate-200 text-slate-700 hover:bg-slate-300 dark:bg-gray-700/50 dark:text-gray-300 dark:hover:bg-gray-700'}`}
                              title="Archive this report"
                            >
                              <Archive size={15} />
                              <span className="text-xs font-medium">Archive</span>
                            </button>
                          </>
                        );
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {currentList.length === 0 && (
          <div className="p-12 text-center text-slate-500 dark:text-gray-500 flex flex-col items-center gap-3">
            <Archive size={40} className="text-slate-200 dark:text-white/10" />
            <p>
              {searchQuery
                ? `No results for "${searchQuery}" in ${activeTab === 'incidents' ? 'user reports' : activeTab === 'solved' ? 'solved incidents' : 'this category'}`
                : `No ${activeTab === 'incidents' ? 'user reports' : activeTab === 'solved' ? 'solved incidents' : 'incidents'} found`
              }
            </p>
          </div>
        )}

        {/* ── Pagination Bar ── */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-6 py-4 border-t border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02]">
            <p className="text-sm text-slate-500 dark:text-gray-400">
              Showing <span className="font-semibold text-slate-700 dark:text-white">{(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, currentList.length)}</span> of <span className="font-semibold text-slate-700 dark:text-white">{currentList.length}</span>
            </p>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="px-3 py-1.5 rounded-lg text-sm font-medium bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-300 hover:bg-slate-50 dark:hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                ← Prev
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .filter(p => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
                .reduce((acc, p, idx, arr) => {
                  if (idx > 0 && p - arr[idx - 1] > 1) acc.push('...');
                  acc.push(p);
                  return acc;
                }, [])
                .map((item, idx) =>
                  item === '...' ? (
                    <span key={`ellipsis-${idx}`} className="px-2 text-slate-400">…</span>
                  ) : (
                    <button
                      key={item}
                      onClick={() => setCurrentPage(item)}
                      className={`w-8 h-8 rounded-lg text-sm font-medium transition-all ${item === currentPage
                        ? 'bg-primary-500 text-white shadow-[0_2px_8px_rgba(59,130,246,0.4)]'
                        : 'bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-300 hover:bg-slate-50 dark:hover:bg-white/10'
                        }`}
                    >
                      {item}
                    </button>
                  )
                )
              }
              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="px-3 py-1.5 rounded-lg text-sm font-medium bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-300 hover:bg-slate-50 dark:hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                Next →
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Archive Confirmation Modal ── */}
      {archiveModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={closeArchiveModal}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="archive-incident-title"
            className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl overflow-hidden flex flex-col"
            style={{ width: 'min(480px, 95vw)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 py-4 bg-gradient-to-r from-slate-700 to-slate-600 flex-shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-white/20 rounded-xl flex items-center justify-center">
                  <Archive size={16} className="text-white" />
                </div>
                <div>
                  <h3 id="archive-incident-title" className="text-white font-bold text-lg leading-none">Archive Incident</h3>
                  <p className="text-white/70 text-xs mt-0.5">Provide a reason before confirming</p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeArchiveModal}
                disabled={Boolean(archivingId)}
                aria-label="Close archive dialog"
                className="w-9 h-9 bg-white/20 hover:bg-white/30 rounded-xl flex items-center justify-center transition-colors disabled:opacity-50"
              >
                <X size={18} className="text-white" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <p className="text-sm text-slate-600 dark:text-gray-400">
                You are about to archive incident <span className="font-semibold text-slate-900 dark:text-white font-mono">{getIncidentLocation(archiveModal.incident)}</span>. Add a reason for the archive action.
              </p>
                {isBrgyAdmin && archiveModal.recordSource === 'incident' && getIncidentStatus(archiveModal.incident) === 'fabricated' && (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                    If a fabrication decision is pending,{' '}
                    <Link
                      to={`/fabricated-reports?reportId=${encodeURIComponent(archiveModal.incident.id)}`}
                      className="font-semibold underline"
                    >
                      complete the review
                    </Link>
                    {' '}before archiving the report.
                  </p>
                )}
              <p className="break-all rounded-lg bg-slate-50 px-3 py-2 text-center text-xs text-slate-600 dark:bg-white/[0.04] dark:text-gray-300">
                Incident ID: <span className="font-mono font-semibold text-slate-800 dark:text-white">{archiveModal.incident.id}</span>
              </p>
              <div>
                <label htmlFor="archive-reason" className="block text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider mb-2">
                  Reason for Archiving <span className="text-red-500">*</span>
                </label>
                <textarea
                  id="archive-reason"
                  rows={4}
                  autoFocus
                  placeholder="Explain why this incident is being archived…"
                  value={archiveReason}
                  onChange={(e) => { setArchiveReason(e.target.value); setArchiveError(''); }}
                  disabled={Boolean(archivingId)}
                  className="w-full px-4 py-3 bg-white dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-500 text-slate-900 dark:text-white text-sm transition-all resize-none leading-relaxed placeholder-slate-400 dark:placeholder-gray-500 disabled:opacity-60"
                />
                {!archiveReason.trim() && (
                  <p className="mt-1.5 text-xs text-red-500 dark:text-red-400">A reason is required to archive this incident.</p>
                )}
                {archiveError && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{archiveError}</p>}
              </div>
            </div>

            <div className="flex gap-3 px-6 py-4 border-t border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02]">
              <button
                type="button"
                onClick={confirmArchive}
                disabled={!archiveReason.trim() || Boolean(archivingId)}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl transition-all font-medium text-sm"
              >
                <Archive size={15} />
                {archivingId === archiveModal.incident.id ? 'Archiving…' : 'Confirm Archive'}
              </button>
              <button
                type="button"
                onClick={closeArchiveModal}
                disabled={Boolean(archivingId)}
                className="flex-1 px-4 py-2.5 bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-white rounded-xl hover:bg-slate-200 dark:hover:bg-white/10 transition-all font-medium text-sm disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Incident Action Confirmation Modal ── */}
      {incidentActionModal && (() => {
        const isConfirm = incidentActionModal.action === 'confirm';
        const actionLabel = isConfirm ? 'Confirm' : 'Archive';
        const incidentId = incidentActionModal.incident.id;
        return (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto p-4 bg-black/60 backdrop-blur-sm"
            onClick={closeIncidentActionModal}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="incident-action-title"
              className="my-auto w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 p-6 shadow-2xl sm:p-7"
              onClick={(e) => e.stopPropagation()}
            >
              <div className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full ${isConfirm ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400' : 'bg-slate-100 text-slate-700 dark:bg-slate-700/60 dark:text-slate-200'}`}>
                {isConfirm ? <CheckCircle size={28} aria-hidden="true" /> : <Archive size={27} aria-hidden="true" />}
              </div>
              <h2 id="incident-action-title" className="text-center text-lg font-bold text-slate-900 dark:text-white">
                {isConfirm ? 'Confirm incident' : 'Archive incident'}
              </h2>
              <p className="mt-3 text-center text-sm leading-relaxed text-slate-600 dark:text-gray-300">
                {isConfirm
                  ? 'Are you sure you want to confirm this incident?'
                  : 'Are you sure you want to archive this incident?'}
              </p>
              <p className="mt-3 break-all rounded-lg bg-slate-50 px-3 py-2 text-center text-xs text-slate-600 dark:bg-white/[0.04] dark:text-gray-300">
                Incident ID: <span className="font-mono font-semibold text-slate-800 dark:text-white">{incidentId}</span>
              </p>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
                <button
                  type="button"
                  onClick={closeIncidentActionModal}
                  disabled={incidentActionSaving}
                  className="w-full rounded-xl border border-slate-200 bg-slate-100 px-5 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:text-gray-200 dark:hover:bg-white/10 sm:w-auto"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmIncidentAction}
                  disabled={incidentActionSaving}
                  className={`w-full rounded-xl px-5 py-2.5 text-sm font-semibold text-white transition-colors disabled:cursor-wait disabled:opacity-60 sm:w-auto ${isConfirm ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-slate-700 hover:bg-slate-800'}`}
                >
                  {incidentActionSaving ? (isConfirm ? 'Confirming…' : 'Archiving…') : actionLabel}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Incident Action Result Alert ── */}
      {incidentResultAlert && (() => {
        const succeeded = incidentResultAlert.type === 'success';
        const isConfirm = incidentResultAlert.action === 'confirm';
        const isRestore = incidentResultAlert.action === 'restore';
        return (
          <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto p-4 bg-black/60 backdrop-blur-sm">
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="incident-result-title"
              aria-describedby="incident-result-message"
              className="my-auto w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900 sm:p-7"
            >
              <div className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full ${succeeded ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400' : 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-400'}`}>
                {succeeded
                  ? <CheckCircle size={30} aria-hidden="true" />
                  : <AlertCircle size={30} aria-hidden="true" />}
              </div>
              <h2 id="incident-result-title" className="text-center text-lg font-bold text-slate-900 dark:text-white">
                {succeeded
                  ? 'Incident Confirmed Successfully!'
                  : `Incident ${isRestore ? 'Restore' : isConfirm ? 'Confirmation' : 'Archive'} Failed`}
              </h2>
              <p id="incident-result-message" className="mt-3 text-center text-sm leading-relaxed text-slate-600 dark:text-gray-300">
                {succeeded
                  ? 'The incident has been confirmed and moved to the active Incidents section.'
                  : incidentResultAlert.error || `The incident could not be ${isConfirm ? 'confirmed' : 'archived'}. Please try again.`}
              </p>
              <div className="mt-5 space-y-2 rounded-xl bg-slate-50 px-4 py-3 text-sm dark:bg-white/[0.04]">
                <p className="break-all text-slate-700 dark:text-gray-200">
                  <span className="font-medium text-slate-500 dark:text-gray-400">Incident ID: </span>
                  <span className="font-mono font-semibold">{incidentResultAlert.id}</span>
                </p>
                {succeeded && (
                  <>
                    <p className="text-slate-700 dark:text-gray-200">
                      <span className="font-medium text-slate-500 dark:text-gray-400">New status: </span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">Active</span>
                    </p>
                    <p className="text-slate-700 dark:text-gray-200">
                      <span className="font-medium text-slate-500 dark:text-gray-400">Destination: </span>
                      <span className="font-semibold text-slate-900 dark:text-white">Active Incidents</span>
                    </p>
                  </>
                )}
              </div>
              {incidentResultAlert.openFabricationReview && (
                <Link
                  to={`/fabricated-reports?reportId=${encodeURIComponent(incidentResultAlert.id)}`}
                  className="mt-4 inline-block text-sm font-semibold text-primary-600 underline dark:text-primary-400"
                >
                  Open fabricated report review
                </Link>
              )}
              <button
                type="button"
                autoFocus
                onClick={() => setIncidentResultAlert(null)}
                className={`mt-6 w-full rounded-xl px-5 py-2.5 text-sm font-semibold text-white transition-colors ${succeeded ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'}`}
              >
                OK
              </button>
            </div>
          </div>
        );
      })()}

      {/* ── Incident Details Modal ── */}
      {detailModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => setDetailModal(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl overflow-hidden flex flex-col"
            style={{ width: 'min(560px, 95vw)', maxHeight: '85vh' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal header */}
            <div className="flex items-center justify-between px-6 py-4 bg-gradient-to-r from-primary-600 to-primary-500 flex-shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-white/20 rounded-xl flex items-center justify-center">
                  <Eye size={16} className="text-white" />
                </div>
                <div>
                  <h3 className="text-white font-bold text-lg leading-none">Incident Details</h3>
                  <p className="text-white/70 text-xs mt-0.5">ID: {detailModal.id}</p>
                </div>
              </div>
              <button
                onClick={() => setDetailModal(null)}
                className="w-9 h-9 bg-white/20 hover:bg-white/30 rounded-xl flex items-center justify-center transition-colors"
              >
                <X size={18} className="text-white" />
              </button>
            </div>

            {/* Modal body */}
            <div className="p-6 overflow-y-auto space-y-5">
              {/* Type badge */}
              <div>
                <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1.5">Incident Type</p>
                {(() => {
                  const rawType = detailModal.crime_type || detailModal.crimeType || detailModal.type;
                  const { label, cls } = getTypeBadge(rawType);
                  return <span className={`inline-flex items-center px-3 py-1.5 rounded-full text-sm font-semibold border ${cls}`}>{label}</span>;
                })()}
              </div>

              {/* Info grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Location */}
                <div className="sm:col-span-2">
                  <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1">Location</p>
                  <p className="text-sm text-slate-800 dark:text-gray-200 leading-relaxed">
                    {getIncidentLocation(detailModal)}
                  </p>
                </div>

                {/* Coordinates */}
                {detailCoordinates && (
                  <>
                    <div>
                      <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1">Latitude</p>
                      <p className="text-sm font-mono text-primary-600 dark:text-primary-400">{detailCoordinates.latitude.toFixed(6)}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1">Longitude</p>
                      <p className="text-sm font-mono text-primary-600 dark:text-primary-400">{detailCoordinates.longitude.toFixed(6)}</p>
                    </div>
                  </>
                )}

                {/* Date & Time */}
                <div>
                  <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1">Date & Time</p>
                  <p className="text-sm text-slate-800 dark:text-gray-200">{detailModal.timestamp ? new Date(detailModal.timestamp).toLocaleString() : '—'}</p>
                </div>

                {/* Status */}
                <div>
                  <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1">Status</p>
                  <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${getStatusBadge(detailModal.status || 'active')}`}>
                    {(detailModal.status || 'active').charAt(0).toUpperCase() + (detailModal.status || 'active').slice(1)}
                  </span>
                  {isBrgyAdmin && modalIsIncidentReport && getIncidentStatus(detailModal) === 'fabricated' && (
                    <Link
                      to={`/fabricated-reports?reportId=${encodeURIComponent(detailModal.id)}`}
                      className="block mt-2 text-sm font-medium text-primary-600 underline dark:text-primary-400"
                    >
                      Open fabricated report review
                    </Link>
                  )}
                </div>
              </div>

              {/* Divider */}
              <hr className="border-slate-200 dark:border-white/10" />

              {/* Complainant & Respondent */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1">Complainant</p>
                  <p className="text-sm text-slate-800 dark:text-gray-200">
                    {modalComplainantName || (
                      <span className="text-slate-400 dark:text-gray-600 italic">
                        {modalReporterIsLoading ? 'Loading…' : 'Not specified'}
                      </span>
                    )}
                  </p>
                  {detailModal.complainant_gender && (
                    <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">Gender: <span className="font-semibold text-slate-700 dark:text-gray-300">{detailModal.complainant_gender}</span></p>
                  )}
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1">Respondent</p>
                  <p className="text-sm text-slate-800 dark:text-gray-200">{detailModal.respondent || <span className="text-slate-400 dark:text-gray-600 italic">Not specified</span>}</p>
                  {detailModal.respondent_gender && (
                    <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">Gender: <span className="font-semibold text-slate-700 dark:text-gray-300">{detailModal.respondent_gender}</span></p>
                  )}
                </div>
              </div>
              {/* Involved Person */}
              <div>
                <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1">Involved Person</p>
                <p className="text-sm text-slate-800 dark:text-gray-200">
                  {detailModal.involved_person_name || <span className="text-slate-400 dark:text-gray-600 italic">None</span>}
                </p>
                <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">
                  Gender: <span className="font-semibold text-slate-700 dark:text-gray-300">{detailModal.involved_person_gender || 'N/A'}</span>
                </p>
              </div>

              {/* Incident Description */}
              {(detailModal.description) && (
                <>
                  <hr className="border-slate-200 dark:border-white/10" />
                  <div>
                    <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-2">Incident Description</p>
                    <div className="bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 rounded-xl px-4 py-3">
                      <p className="text-sm text-slate-800 dark:text-gray-200 leading-relaxed whitespace-pre-wrap">{detailModal.description}</p>
                    </div>
                  </div>
                </>
              )}
              {!detailModal.description && (
                <>
                  <hr className="border-slate-200 dark:border-white/10" />
                  <div>
                    <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-2">Incident Description</p>
                    <p className="text-sm text-slate-400 dark:text-gray-600 italic">No description provided.</p>
                  </div>
                </>
              )}

              {/* Created / Updated timestamps */}
              {(detailModal.createdAt || detailModal.updatedAt) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  {detailModal.createdAt && (
                    <div>
                      <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1">Created At</p>
                      <p className="text-xs text-slate-500 dark:text-gray-400">{new Date(detailModal.createdAt.seconds ? detailModal.createdAt.seconds * 1000 : detailModal.createdAt).toLocaleString()}</p>
                    </div>
                  )}
                  {detailModal.updatedAt && (
                    <div>
                      <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1">Last Updated</p>
                      <p className="text-xs text-slate-500 dark:text-gray-400">{new Date(detailModal.updatedAt.seconds ? detailModal.updatedAt.seconds * 1000 : detailModal.updatedAt).toLocaleString()}</p>
                    </div>
                  )}
                </div>
              )}

              <div>
                <p className="text-xs font-semibold text-slate-400 dark:text-gray-500 uppercase tracking-wider mb-1">
                  {['fabricated', 'unverified'].includes(getIncidentStatus(detailModal)) ? 'Status Changed By' : 'Verified By'}
                </p>
                <p className="text-xs text-slate-500 dark:text-gray-400">{modalVerifiedText}</p>
              </div>
            </div>

            {/* Modal footer */}
            <div className="flex gap-3 px-6 py-4 border-t border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02] flex-shrink-0">
              {(detailModal.status || 'active') === 'solved' && (
                <div className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-500/30 rounded-xl font-medium text-sm">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
                  View Only — Solved &amp; Locked
                </div>
              )}
              {isSuperAdmin && !modalIsIncidentReport && detailModal.status !== 'solved' && (
                <button type="button" className="px-4 py-2.5 text-sm font-semibold text-primary-600 dark:text-primary-400" onClick={() => {
                  handleEdit(detailModal);
                  setDetailModal(null);
                }}>Edit incident</button>
              )}
              {modalIsIncidentReport && Number(detailModal.photoCount) > 0 && (
                <button type="button" className="px-4 py-2.5 text-sm font-semibold text-primary-600 dark:text-primary-400"
                  onClick={() => openPhotoModal(detailModal.id)}>View photos</button>
              )}
              <button
                onClick={() => setDetailModal(null)}
                className="flex-1 px-4 py-2.5 bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-white rounded-xl hover:bg-slate-200 dark:hover:bg-white/10 transition-all font-medium text-sm"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Solve Confirmation Modal ── */}
      {solveModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => { setSolveModal(null); setSolveReason(''); }}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl overflow-hidden flex flex-col"
            style={{ width: 'min(480px, 95vw)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 bg-gradient-to-r from-blue-600 to-blue-500 flex-shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-white/20 rounded-xl flex items-center justify-center">
                  <CheckSquare size={16} className="text-white" />
                </div>
                <div>
                  <h3 className="text-white font-bold text-lg leading-none">Mark as Solved</h3>
                  <p className="text-white/70 text-xs mt-0.5">Provide a reason before confirming</p>
                </div>
              </div>
              <button
                onClick={() => { setSolveModal(null); setSolveReason(''); }}
                className="w-9 h-9 bg-white/20 hover:bg-white/30 rounded-xl flex items-center justify-center transition-colors"
              >
                <X size={18} className="text-white" />
              </button>
            </div>

            {/* Body */}
            <div className="p-6 space-y-4">
              <p className="text-sm text-slate-600 dark:text-gray-400">
                You are about to mark incident <span className="font-semibold text-slate-900 dark:text-white font-mono">{solveModal.name}</span> as <span className="font-semibold text-blue-600 dark:text-blue-400">Solved</span>. This action is permanent and cannot be undone.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider mb-2">
                  Reason for Solving <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={4}
                  autoFocus
                  placeholder="Describe how the incident was resolved, who responded, and any relevant outcome…"
                  value={solveReason}
                  onChange={(e) => setSolveReason(e.target.value)}
                  className="w-full px-4 py-3 bg-white dark:bg-dark-900/50 border border-slate-300 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-900 dark:text-white text-sm transition-all resize-none leading-relaxed placeholder-slate-400 dark:placeholder-gray-500"
                />
                {solveReason.trim() === '' && (
                  <p className="mt-1.5 text-xs text-red-500 dark:text-red-400">A reason is required to mark as solved.</p>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="flex gap-3 px-6 py-4 border-t border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02]">
              <button
                onClick={handleSolve}
                disabled={!solveReason.trim() || solvingId === solveModal.id}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl transition-all font-medium text-sm shadow-[0_4px_12px_rgba(37,99,235,0.35)]"
              >
                <CheckSquare size={15} />
                {solvingId === solveModal.id ? 'Saving…' : 'Confirm Solved'}
              </button>
              <button
                onClick={() => { setSolveModal(null); setSolveReason(''); }}
                className="flex-1 px-4 py-2.5 bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-white rounded-xl hover:bg-slate-200 dark:hover:bg-white/10 transition-all font-medium text-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Photo Lightbox Modal ── */}
      {photoModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm"
          onClick={() => setPhotoModal(null)}
        >
          <div
            className="relative flex flex-col items-center gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Close button */}
            <button
              onClick={() => setPhotoModal(null)}
              aria-label="Close photos"
              className="absolute -top-12 right-0 w-9 h-9 bg-white/20 hover:bg-white/30 rounded-xl flex items-center justify-center transition-colors"
            >
              <X size={18} className="text-white" />
            </button>

            {photoModal.loading ? (
              <div className="text-white text-sm animate-pulse px-8 py-12">Loading photos…</div>
            ) : photoModal.error ? (
              <div role="alert" className="flex flex-col items-center gap-4 px-8 py-12 text-sm text-white">
                <p>Photos could not be loaded.</p>
                <button type="button" onClick={() => openPhotoModal(photoModal.incidentId)}
                  className="rounded-xl bg-white/20 px-4 py-2 hover:bg-white/30">Try again</button>
              </div>
            ) : photoModal.photos.length === 0 ? (
              <div className="text-white/60 text-sm px-8 py-12">No photos found</div>
            ) : (
              <>
                {/* Main image */}
                <div className="relative">
                  <img
                    src={photoModal.photos[photoModal.index]}
                    alt={`Evidence ${photoModal.index + 1}`}
                    className="max-h-[70vh] max-w-[85vw] rounded-2xl shadow-2xl object-contain"
                  />
                  {/* Prev / Next arrows */}
                  {photoModal.photos.length > 1 && (
                    <>
                      <button
                        onClick={() => setPhotoModal(p => ({ ...p, index: (p.index - 1 + p.photos.length) % p.photos.length }))}
                        className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 bg-black/50 hover:bg-black/70 rounded-xl flex items-center justify-center transition-colors"
                      >
                        <ChevronLeft size={20} className="text-white" />
                      </button>
                      <button
                        onClick={() => setPhotoModal(p => ({ ...p, index: (p.index + 1) % p.photos.length }))}
                        className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 bg-black/50 hover:bg-black/70 rounded-xl flex items-center justify-center transition-colors"
                      >
                        <ChevronRight size={20} className="text-white" />
                      </button>
                    </>
                  )}
                </div>

                {/* Thumbnails strip */}
                {photoModal.photos.length > 1 && (
                  <div className="flex gap-2">
                    {photoModal.photos.map((url, i) => (
                      <button
                        key={i}
                        onClick={() => setPhotoModal(p => ({ ...p, index: i }))}
                        className={`w-14 h-14 rounded-xl overflow-hidden border-2 transition-all ${i === photoModal.index
                          ? 'border-primary-400 scale-105'
                          : 'border-white/20 opacity-60 hover:opacity-100'
                          }`}
                      >
                        <img src={url} alt={`thumb-${i}`} className="w-full h-full object-cover" />
                      </button>
                    ))}
                  </div>
                )}

                {/* Counter */}
                <p className="text-white/60 text-sm">
                  {photoModal.index + 1} / {photoModal.photos.length}
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default CrimeManagementPage;
