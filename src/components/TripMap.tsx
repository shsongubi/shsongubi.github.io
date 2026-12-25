import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import React, {useEffect, useRef} from 'react';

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

const html = (m: MapMarker) => {
    const size = m.kind === 'me' ? 18 : m.active ? 36 : m.kind === 'result' ? 26 : m.kind === 'new' ? 34 : 28;
    const bg = m.done ? '#1f3a33' : m.kind === 'start' || m.kind === 'parking' ? '#374151' : m.kind === 'result' ? '#6366f1' : m.kind === 'new' ? '#f59e0b' : m.kind === 'me' ? '#60a5fa' : m.color ?? '#10b981';
    const border = m.active || m.kind === 'new' || m.kind === 'me' ? '3px solid #fff' : '2px solid #0b111c';
    const glow = m.kind === 'me' ? ';box-shadow:0 0 0 8px #60a5fa40' : ';box-shadow:0 2px 6px #0008';
    return `<div style="width:${size}px;height:${size}px;border-radius:50%;display:grid;place-items:center;font:800 ${m.active ? 15 : 12}px/1 system-ui,sans-serif;color:${m.done ? '#6ee7b7' : '#fff'};background:${bg};border:${border}${glow};opacity:${m.dim ? 0.45 : 1};transform:translate(-50%,-50%)">${m.label}</div>`;
};

/** 여행 지도 (OpenStreetMap). 선은 장소를 순서대로 직선으로 잇는다 */
const TripMap: React.FC<Props> = ({markers, lines, fitKey, fitTo, picking, onMarker, onPick, onDrag, className = ''}) => {
    const el = useRef<HTMLDivElement>(null);
    const map = useRef<L.Map | null>(null);
    const layer = useRef<L.LayerGroup | null>(null);
    const handlers = useRef({onMarker, onPick, onDrag, picking});
    handlers.current = {onMarker, onPick, onDrag, picking};

    useEffect(() => {
        if (!el.current || map.current) return;
        const m = L.map(el.current, {zoomControl: true, attributionControl: true}).setView([36.3, 127.8], 7);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© OpenStreetMap'}).addTo(m);
        layer.current = L.layerGroup().addTo(m);
        m.on('click', e => {
            if (handlers.current.picking) handlers.current.onPick?.({lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6)});
        });
        map.current = m;
        // 화면 크기가 바뀌면 다시 그리기
        const ro = new ResizeObserver(() => m.invalidateSize());
        ro.observe(el.current);
        return () => {
            ro.disconnect();
            m.remove();
            map.current = null;
        };
    }, []);

    useEffect(() => {
        const g = layer.current;
        if (!g) return;
        g.clearLayers();
        lines.forEach(l => {
            if (l.points.length > 1) L.polyline(l.points.map(p => [p.lat, p.lng]), {color: l.color, weight: l.weight ?? 4, opacity: l.opacity ?? 0.9, dashArray: l.dash}).addTo(g);
        });
        markers.forEach(mk => {
            const marker = L.marker([mk.lat, mk.lng], {
                icon: L.divIcon({className: '', html: html(mk), iconSize: [0, 0]}),
                draggable: !!mk.draggable,
                zIndexOffset: mk.active || mk.kind === 'new' ? 1000 : mk.kind === 'result' ? 500 : 0,
                keyboard: true,
                title: mk.label,
            }).addTo(g);
            marker.on('click', () => handlers.current.onMarker?.(mk.id));
            if (mk.draggable) marker.on('dragend', () => {
                const ll = marker.getLatLng();
                handlers.current.onDrag?.(mk.id, {lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6)});
            });
        });
    }, [markers, lines]);

    useEffect(() => {
        const m = map.current;
        const pts = fitTo ?? markers;
        if (!m || !pts.length) return;
        if (pts.length === 1) m.setView([pts[0].lat, pts[0].lng], Math.max(m.getZoom(), 14));
        else m.fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lng] as [number, number])), {padding: [40, 40], maxZoom: 15});
    }, [fitKey]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <div className={`relative isolate ${className}`}>
            <div ref={el} className={`h-full w-full bg-[#0e1a1f] ${picking ? 'cursor-crosshair' : ''}`} />
            {picking && (
                <div className="pointer-events-none absolute left-1/2 top-3 z-[600] -translate-x-1/2 whitespace-nowrap rounded-full border border-emerald-500 bg-emerald-950 px-4 py-2 text-sm text-emerald-200">
                    {picking}
                </div>
            )}
        </div>
    );
};

export default TripMap;
