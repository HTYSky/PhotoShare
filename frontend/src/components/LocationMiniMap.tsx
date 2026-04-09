import { useLayoutEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

function mapsUrl(lat: number, lon: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
}

/**
 * Carto Dark Matter（dark_all）：本身是深色底图，不会呈彩色浅色。
 * 对瓦片层略提亮、略增对比，减轻纯黑死闷感，又保持深色风格。
 */
const BASE_TILE =
  "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png";

export function LocationMiniMap({ lat, lon }: { lat: number; lon: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const map = L.map(el, {
      zoomControl: true,
      attributionControl: false,
    }).setView([lat, lon], 15);

    L.tileLayer(BASE_TILE, {
      subdomains: "abcd",
      maxZoom: 20,
    }).addTo(map);

    L.circleMarker([lat, lon], {
      radius: 7,
      color: "#22d3ee",
      weight: 2,
      fillColor: "#22d3ee",
      fillOpacity: 0.9,
    }).addTo(map);

    mapRef.current = map;
    requestAnimationFrame(() => {
      map.invalidateSize();
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [lat, lon]);

  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950">
      <div
        ref={containerRef}
        role="img"
        aria-label="拍摄位置地图"
        className="leaflet-location-mini h-44 w-full bg-[#0e0e0e] [&_.leaflet-tile-pane]:brightness-[1.1] [&_.leaflet-tile-pane]:contrast-[1.07] [&_.leaflet-tile-pane]:saturate-[0.92] [&_.leaflet-control-zoom]:overflow-hidden [&_.leaflet-control-zoom]:rounded-md [&_.leaflet-control-zoom]:!border [&_.leaflet-control-zoom]:!border-zinc-600 [&_.leaflet-control-zoom]:!bg-zinc-900 [&_.leaflet-control-zoom]:!shadow-none [&_.leaflet-control-zoom_a]:!m-0 [&_.leaflet-control-zoom_a]:!h-7 [&_.leaflet-control-zoom_a]:!w-7 [&_.leaflet-control-zoom_a]:!border-solid [&_.leaflet-control-zoom_a]:!border-zinc-600 [&_.leaflet-control-zoom_a]:!bg-zinc-800 [&_.leaflet-control-zoom_a]:!text-base [&_.leaflet-control-zoom_a]:!font-medium [&_.leaflet-control-zoom_a]:!leading-7 [&_.leaflet-control-zoom_a]:!text-zinc-100 [&_.leaflet-control-zoom_a]:!no-underline [&_.leaflet-control-zoom-in]:!border-b [&_.leaflet-control-zoom-in]:!border-b-zinc-600 [&_.leaflet-control-zoom_a:hover]:!bg-zinc-700 [&_.leaflet-control-zoom_a:hover]:!text-white [&_.leaflet-control-zoom_a.leaflet-disabled]:!cursor-not-allowed [&_.leaflet-control-zoom_a.leaflet-disabled]:!bg-zinc-900 [&_.leaflet-control-zoom_a.leaflet-disabled]:!text-zinc-500"
      />
      <div className="flex flex-col gap-1.5 border-t border-zinc-800 px-2.5 py-2 text-[10px] text-zinc-400">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate font-mono">
            {lat.toFixed(5)}°, {lon.toFixed(5)}°
          </span>
          <a
            href={mapsUrl(lat, lon)}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 text-cyan-500/90 hover:underline"
          >
            在 OSM 中打开
          </a>
        </div>
        <p className="leading-snug text-zinc-500">
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer"
            className="hover:text-zinc-400 hover:underline"
          >
            © OpenStreetMap 贡献者
          </a>
          <span className="mx-1">·</span>
          <a
            href="https://carto.com/attribution"
            target="_blank"
            rel="noreferrer"
            className="hover:text-zinc-400 hover:underline"
          >
            CARTO
          </a>
        </p>
      </div>
    </div>
  );
}
