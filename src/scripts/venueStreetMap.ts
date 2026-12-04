import L from 'leaflet';
import 'leaflet.markercluster';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';

export interface MapVenue {
  id: string;
  name: string;
  address: string;
  lat: number;
  lon: number;
  directions: string;
}

export function openStreetMap(container: HTMLElement, venues: Map<string, MapVenue>, select: (id: string) => void, tileError: () => void) {
  const map = L.map(container, { scrollWheelZoom: false, maxZoom: 19 }).setView([26.54, -81.92], 10);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  }).on('tileerror', tileError).addTo(map);

  const totals = new WeakMap<L.Marker, number>();
  function pin(count: number, label: string, variant = '') {
    const number = document.createElement('span');
    number.textContent = String(count);
    number.setAttribute('aria-label', label);
    return L.divIcon({ html: number, className: 'venue-pin ' + variant, iconSize: [34, 34], iconAnchor: [17, 17] });
  }
  const pins = L.markerClusterGroup({
    maxClusterRadius: 36,
    showCoverageOnHover: false,
    animate: false,
    iconCreateFunction(cluster) {
      const count = cluster.getAllChildMarkers().reduce((sum, marker) => sum + (totals.get(marker) ?? 0), 0);
      return pin(count, count + ' event stops at nearby venues; zoom in', 'venue-pin-cluster');
    }
  }).addTo(map);

  return (counts: Map<string, number>, selected: string, fit: boolean) => {
    pins.clearLayers();
    const bounds = L.latLngBounds([]);
    const markers: L.Marker[] = [];
    for (const [id, count] of counts) {
      const venue = venues.get(id)!;
      const label = venue.name + ' · ' + venue.address + ' · ' + count + (count === 1 ? ' event' : ' events');
      const marker = L.marker([venue.lat, venue.lon], {
        title: label, alt: label, icon: pin(count, label, id === selected ? 'venue-pin-selected' : '')
      });
      const tooltip = document.createElement('span');
      tooltip.textContent = label;
      marker.bindTooltip(tooltip).on('click', () => select(id));
      marker.on('add', () => marker.getElement()?.setAttribute('aria-label', label));
      totals.set(marker, count);
      bounds.extend(marker.getLatLng());
      markers.push(marker);
    }
    pins.addLayers(markers);
    if (fit && bounds.isValid()) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15, animate: false });
  };
}
