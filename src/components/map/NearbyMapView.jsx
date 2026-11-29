'use client';
// src/components/map/NearbyMapView.jsx
// Free map for "shops near me": MapLibre with OpenStreetMap tiles (no Google Maps billing).
// Shows only real shops from the search answer. No pin is drawn for the person.
// OpenStreetMap's rules: the attribution stays visible, tiles are not prefetched or bulk-loaded.
import { useEffect, useRef, useState } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import { createPinElement } from './ShopMapPin';
import { pinnable } from '@/lib/nearby/shop-links';

export const OSM_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
    },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
};

export default function NearbyMapView({ center, shops, selectedIndex, onSelect, height = 320 }) {
  const boxRef = useRef(null);
  const mapRef = useRef(null);
  const libRef = useRef(null);
  const markersRef = useRef([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  // Create the map once.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const lib = await import('maplibre-gl');
        if (!alive || !boxRef.current) return;
        libRef.current = lib.default || lib;
        const start = center && Number.isFinite(center.lat) ? [center.lng, center.lat] : [78.39, 17.45];
        const map = new libRef.current.Map({
          container: boxRef.current,
          style: OSM_STYLE,
          center: start,
          zoom: 14,
          minZoom: 10,
          maxZoom: 18,
          attributionControl: { compact: false },
        });
        map.addControl(new libRef.current.NavigationControl({ showCompass: false }), 'top-right');
        map.on('load', () => { if (alive) setReady(true); });
        mapRef.current = map;
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      if (mapRef.current) { mapRef.current.remove(); mapRef.current = null; }
    };
  }, []);

  // Draw the pins whenever the shops or the selected shop change.
  useEffect(() => {
    const map = mapRef.current, lib = libRef.current;
    if (!ready || !map || !lib) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];
    const list = pinnable(shops);
    list.forEach((shop) => {
      const index = shops.indexOf(shop);
      const el = createPinElement(shop, { selected: index === selectedIndex, onSelect: () => onSelect && onSelect(index) });
      markersRef.current.push(new lib.Marker({ element: el, anchor: 'bottom' }).setLngLat([Number(shop.shop_lng), Number(shop.shop_lat)]).addTo(map));
    });
    if (list.length > 1) {
      const b = new lib.LngLatBounds();
      list.forEach((s) => b.extend([Number(s.shop_lng), Number(s.shop_lat)]));
      map.fitBounds(b, { padding: 48, maxZoom: 16, duration: 0 });
    } else if (list.length === 1) {
      map.jumpTo({ center: [Number(list[0].shop_lng), Number(list[0].shop_lat)], zoom: 15 });
    } else if (center && Number.isFinite(center.lat)) {
      map.jumpTo({ center: [center.lng, center.lat], zoom: 14 });
    }
  }, [ready, shops, selectedIndex, center, onSelect]);

  if (failed) {
    return (
      <div style={{ height, borderRadius: 14, border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
        The map could not load. The list below still works.
      </div>
    );
  }
  return <div ref={boxRef} data-testid="nearby-map" style={{ height, borderRadius: 14, overflow: 'hidden', border: '1px solid var(--border)' }} />;
}
