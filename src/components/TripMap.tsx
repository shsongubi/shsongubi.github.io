import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import React, {useEffect, useRef, useState} from 'react';
import {type Kakao, loadKakao} from '../utils/kakao';

export interface MapMarker {
    id: string;
    lat: number;
    lng: number;
    label: string;
    color?: string;
    kind?: 'stop' | 'start' | 'parking' | 'result' | 'new' | 'me' | 'want';
    dim?: boolean;
    active?: boolean;
    done?: boolean;
    draggable?: boolean;
}
export interface MapLine {
    points: {lat: number; lng: number}[];
    color: string;
    weight?: number;
    opacity?: number;
    dash?: string;
}

interface Props {
    markers: MapMarker[];
    lines: MapLine[];
    fitKey: string;                         // 바뀌면 화면을 다시 맞춘다
    fitTo?: {lat: number; lng: number}[];
    picking?: string | null;                // 안내 문구가 있으면 지도 누르기 모드
    onMarker?: (id: string) => void;
    onPick?: (p: {lat: number; lng: number}) => void;
    onDrag?: (id: string, p: {lat: number; lng: number}) => void;
    className?: string;
}

const round = (n: number) => +n.toFixed(6);
const size = (m: MapMarker) => (m.kind === 'me' ? 18 : m.active ? 36 : m.kind === 'result' ? 26 : m.kind === 'new' ? 34 : 28);
const style = (m: MapMarker) => {
    const bg = m.done ? '#1f3a33' : m.kind === 'start' || m.kind === 'parking' ? '#374151' : m.kind === 'result' ? '#6366f1' : m.kind === 'new' ? '#f59e0b' : m.kind === 'me' ? '#60a5fa' : m.color ?? '#10b981';
    const border = m.active || m.kind === 'new' || m.kind === 'me' ? '3px solid #fff' : '2px solid #0b111c';
    const glow = m.kind === 'me' ? 'box-shadow:0 0 0 8px #60a5fa40' : 'box-shadow:0 2px 6px #0008';
    const s = size(m);
    return `width:${s}px;height:${s}px;border-radius:50%;display:grid;place-items:center;font:800 ${m.active ? 15 : 12}px/1 system-ui,sans-serif;color:${m.done ? '#6ee7b7' : '#fff'};background:${bg};border:${border};${glow};opacity:${m.dim ? 0.45 : 1};cursor:pointer;user-select:none`;
};
const html = (m: MapMarker) => `<div style="${style(m)};transform:translate(-50%,-50%)">${m.label}</div>`;

/** 여행 지도. 카카오맵을 먼저 쓰고, 불러오지 못하면 OpenStreetMap(Leaflet). 선은 장소를 순서대로 직선으로 잇는다 */
const TripMap: React.FC<Props> = props => {
    const {markers, lines, fitKey, fitTo, picking, className = ''} = props;
    const el = useRef<HTMLDivElement>(null);
    const [engine, setEngine] = useState<'loading' | 'kakao' | 'leaflet'>('loading');
    const kmap = useRef<{kakao: Kakao; map: Kakao; items: Kakao[]} | null>(null);
    const lmap = useRef<{map: L.Map; layer: L.LayerGroup} | null>(null);
    const handlers = useRef(props);
    handlers.current = props;

    // 엔진 고르기 + 지도 만들기
    useEffect(() => {
        let alive = true;
        let ro: ResizeObserver | null = null;
        loadKakao().then(kakao => {
            if (!alive || !el.current) return;
            if (kakao) {
                const map = new kakao.maps.Map(el.current, {center: new kakao.maps.LatLng(36.3, 127.8), level: 12});
                map.addControl(new kakao.maps.ZoomControl(), kakao.maps.ControlPosition.RIGHT);
                kakao.maps.event.addListener(map, 'click', (e: Kakao) => {
                    if (handlers.current.picking) handlers.current.onPick?.({lat: round(e.latLng.getLat()), lng: round(e.latLng.getLng())});
                });
                kmap.current = {kakao, map, items: []};
                ro = new ResizeObserver(() => map.relayout());
                setEngine('kakao');
            } else {
                const map = L.map(el.current, {zoomControl: true}).setView([36.3, 127.8], 7);
                L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© OpenStreetMap'}).addTo(map);
                map.on('click', e => {
                    if (handlers.current.picking) handlers.current.onPick?.({lat: round(e.latlng.lat), lng: round(e.latlng.lng)});
                });
                lmap.current = {map, layer: L.layerGroup().addTo(map)};
                ro = new ResizeObserver(() => map.invalidateSize());
                setEngine('leaflet');
            }
            ro.observe(el.current);
        });
        return () => {
            alive = false;
            ro?.disconnect();
            lmap.current?.map.remove();
            lmap.current = null;
            kmap.current?.items.forEach(i => i.setMap(null));
            kmap.current = null;
        };
    }, []);

    // 선 · 마커 그리기
    useEffect(() => {
        if (engine === 'kakao' && kmap.current) {
            const {kakao, map} = kmap.current;
            kmap.current.items.forEach(i => i.setMap(null));
            const items: Kakao[] = [];
            lines.forEach(l => {
                if (l.points.length < 2) return;
                items.push(new kakao.maps.Polyline({
                    map,
                    path: l.points.map(p => new kakao.maps.LatLng(p.lat, p.lng)),
                    strokeWeight: l.weight ?? 4,
                    strokeColor: l.color,
                    strokeOpacity: l.opacity ?? 0.9,
                    strokeStyle: l.dash ? (l.dash.startsWith('2') ? 'shortdot' : 'dash') : 'solid',
                }));
            });
            markers.forEach(mk => {
                const pos = new kakao.maps.LatLng(mk.lat, mk.lng);
                if (mk.draggable) {
                    // 끌어 옮기는 핀은 카카오 기본 마커
                    const marker = new kakao.maps.Marker({map, position: pos, draggable: true, title: mk.label, zIndex: 20});
                    kakao.maps.event.addListener(marker, 'dragend', () => {
                        const p = marker.getPosition();
                        handlers.current.onDrag?.(mk.id, {lat: round(p.getLat()), lng: round(p.getLng())});
                    });
                    items.push(marker);
                    return;
                }
                const node = document.createElement('div');
                node.setAttribute('style', style(mk));
                node.setAttribute('role', 'button');
                node.setAttribute('aria-label', mk.label || '현재 위치');
                node.textContent = mk.label;
                node.addEventListener('click', e => {
                    e.stopPropagation();
                    handlers.current.onMarker?.(mk.id);
                });
                items.push(new kakao.maps.CustomOverlay({map, position: pos, content: node, xAnchor: 0.5, yAnchor: 0.5, clickable: true, zIndex: mk.active || mk.kind === 'new' ? 10 : mk.kind === 'result' ? 5 : 1}));
            });
            kmap.current.items = items;
        } else if (engine === 'leaflet' && lmap.current) {
            const g = lmap.current.layer;
            g.clearLayers();
            lines.forEach(l => {
                if (l.points.length > 1) L.polyline(l.points.map(p => [p.lat, p.lng]), {color: l.color, weight: l.weight ?? 4, opacity: l.opacity ?? 0.9, dashArray: l.dash}).addTo(g);
            });
            markers.forEach(mk => {
                const marker = L.marker([mk.lat, mk.lng], {
                    icon: L.divIcon({className: '', html: html(mk), iconSize: [0, 0]}),
                    draggable: !!mk.draggable,
                    zIndexOffset: mk.active || mk.kind === 'new' ? 1000 : mk.kind === 'result' ? 500 : 0,
                    title: mk.label,
                }).addTo(g);
                marker.on('click', () => handlers.current.onMarker?.(mk.id));
                if (mk.draggable) marker.on('dragend', () => {
                    const ll = marker.getLatLng();
                    handlers.current.onDrag?.(mk.id, {lat: round(ll.lat), lng: round(ll.lng)});
                });
            });
        }
    }, [markers, lines, engine]);

    // 화면 맞추기
    useEffect(() => {
        const pts = fitTo ?? markers;
        if (!pts.length) return;
        if (engine === 'kakao' && kmap.current) {
            const {kakao, map} = kmap.current;
            if (pts.length === 1) {
                map.setCenter(new kakao.maps.LatLng(pts[0].lat, pts[0].lng));
                if (map.getLevel() > 4) map.setLevel(4);
            } else {
                const b = new kakao.maps.LatLngBounds();
                pts.forEach(p => b.extend(new kakao.maps.LatLng(p.lat, p.lng)));
                map.setBounds(b, 40, 40, 40, 40);
            }
        } else if (engine === 'leaflet' && lmap.current) {
            const m = lmap.current.map;
            if (pts.length === 1) m.setView([pts[0].lat, pts[0].lng], Math.max(m.getZoom(), 14));
            else m.fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lng] as [number, number])), {padding: [40, 40], maxZoom: 15});
        }
    }, [fitKey, engine]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <div className={`relative isolate ${className}`}>
            <div ref={el} className={`h-full w-full bg-[#0e1a1f] ${picking ? 'cursor-crosshair' : ''}`} />
            {engine === 'loading' && <div className="absolute inset-0 grid place-items-center text-sm text-gray-500">지도를 불러오는 중…</div>}
            {picking && (
                <div className="pointer-events-none absolute left-1/2 top-3 z-[600] -translate-x-1/2 whitespace-nowrap rounded-full border border-emerald-500 bg-emerald-950 px-4 py-2 text-sm text-emerald-200">
                    {picking}
                </div>
            )}
        </div>
    );
};

export default TripMap;
