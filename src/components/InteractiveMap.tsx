import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  APIProvider,
  Map as GoogleMap,
  AdvancedMarker,
  useMap,
  useMapsLibrary,
  useApiLoadingStatus,
  APILoadingStatus,
  MapMouseEvent,
} from '@vis.gl/react-google-maps';
import { Coordinates, RESTAURANT_COORDS, calculateDistanceKm, DeliveryZone } from '../types.ts';
import {
  MapPin,
  Navigation,
  Store,
  Bike,
  Crosshair,
  Loader2,
  ExternalLink,
  Search,
  X,
  AlertTriangle,
} from 'lucide-react';

export interface RouteInfo {
  distanceKm: number;
  durationMinutes: number;
  source: 'routes_api' | 'estimate';
}

export interface MapGpsNotice {
  message: string;
  tone: 'info' | 'warning' | 'success';
}

interface InteractiveMapProps {
  restaurantCoords?: Coordinates;
  customerCoords?: Coordinates;
  driverCoords?: Coordinates;
  interactiveMode?: 'pick_customer' | 'move_driver' | 'readonly' | 'edit_zone';
  onPickCoords?: (coords: Coordinates, resolvedAddress?: string) => void;
  onRecenterGps?: () => void;
  gpsLocating?: boolean;
  gpsAccuracyMeters?: number | null;
  gpsNotice?: MapGpsNotice | null;
  enableSearch?: boolean;
  showRoute?: boolean;
  liveTrackingBadge?: boolean;
  onRouteInfo?: (info: RouteInfo | null) => void;
  heightClass?: string;
  customerLabel?: string;
  driverLabel?: string;
  deliveryZones?: DeliveryZone[];
  selectedEditingZone?: DeliveryZone | null;
  onUpdatePolygonPoint?: (pointIndex: number, coords: Coordinates) => void;
}

const PLUS_CODE_PREFIX_RE =
  /^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}(?:,\s*|\s+)?/i;

function cleanPlaceLabel(displayName?: string | null, formattedAddress?: string | null): string {
  const name = (displayName || '').trim();
  const formatted = (formattedAddress || '').replace(PLUS_CODE_PREFIX_RE, '').trim();
  if (name && formatted && !formatted.toLowerCase().startsWith(name.toLowerCase())) {
    return `${name}, ${formatted}`;
  }
  return formatted || name;
}

let cachedKeyPromise: Promise<string> | null = null;

function resolveMapsApiKey(): Promise<string> {
  const viteKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
  if (viteKey) {
    return Promise.resolve(viteKey);
  }
  if (!cachedKeyPromise) {
    cachedKeyPromise = fetch('/api/maps/config')
      .then((res) => (res.ok ? res.json() : { apiKey: '' }))
      .then((json: { apiKey?: string }) => json.apiKey || '')
      .catch(() => '');
  }
  return cachedKeyPromise;
}

// Structural types for Google Maps Places JS SDK (no global @types/google.maps required)
interface PlacePredictionLike {
  text?: { text?: string };
  mainText?: { text?: string };
  secondaryText?: { text?: string };
  toPlace: () => {
    location?: { lat: () => number; lng: () => number } | null;
    formattedAddress?: string | null;
    displayName?: string | null;
    fetchFields: (opts: { fields: string[] }) => Promise<unknown>;
  };
}

interface AutocompleteSuggestionLike {
  placePrediction?: PlacePredictionLike | null;
}

interface PlacesLibLike {
  AutocompleteSessionToken: new () => unknown;
  AutocompleteSuggestion: {
    fetchAutocompleteSuggestions: (req: {
      input: string;
      sessionToken?: unknown;
      language?: string;
      includedRegionCodes?: string[];
      locationBias?: { center: Coordinates; radius: number };
    }) => Promise<{ suggestions: AutocompleteSuggestionLike[] }>;
  };
}

interface ServerSearchSuggestion {
  placeId: string;
  name: string;
  formattedAddress: string;
  coords: Coordinates;
}

interface SearchOption {
  id: string;
  primary: string;
  secondary?: string;
  sdkSuggestion?: AutocompleteSuggestionLike;
  serverResult?: ServerSearchSuggestion;
}

interface PlaceSearchBarProps {
  biasCenter: Coordinates;
  onSelectLocation: (coords: Coordinates, addressLabel: string) => void;
}

const PlaceSearchBar: React.FC<PlaceSearchBarProps> = ({ biasCenter, onSelectLocation }) => {
  const placesLib = useMapsLibrary('places') as unknown as PlacesLibLike | null;
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<SearchOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const sessionTokenRef = useRef<unknown>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  const fetchServerFallback = useCallback(async (text: string): Promise<SearchOption[]> => {
    try {
      const res = await fetch(`/api/geocode/search?q=${encodeURIComponent(text)}`);
      if (!res.ok) return [];
      const json = (await res.json()) as { results?: ServerSearchSuggestion[] };
      return (json.results || []).map((r) => ({
        id: r.placeId,
        primary: r.name,
        secondary: r.formattedAddress !== r.name ? r.formattedAddress : undefined,
        serverResult: r,
      }));
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 3) {
      setOptions([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        if (placesLib?.AutocompleteSuggestion && placesLib?.AutocompleteSessionToken) {
          if (!sessionTokenRef.current) {
            sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
          }
          const { suggestions } =
            await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
              input: trimmed,
              sessionToken: sessionTokenRef.current,
              language: 'es',
              includedRegionCodes: ['cr'],
              locationBias: {
                center: biasCenter,
                radius: 25000,
              },
            });

          if (cancelled) return;

          const sdkOptions: SearchOption[] = (suggestions || [])
            .filter((s) => Boolean(s.placePrediction))
            .map((s, idx) => ({
              id: `sdk_${idx}_${s.placePrediction?.text?.text || ''}`,
              primary:
                s.placePrediction?.mainText?.text ||
                s.placePrediction?.text?.text ||
                trimmed,
              secondary: s.placePrediction?.secondaryText?.text,
              sdkSuggestion: s,
            }));

          if (sdkOptions.length > 0) {
            setOptions(sdkOptions);
            setDropdownOpen(true);
            setSearching(false);
            return;
          }
        }

        // Server proxy fallback when JS Places Autocomplete returns empty or is blocked
        const serverOpts = await fetchServerFallback(trimmed);
        if (!cancelled) {
          setOptions(serverOpts);
          setDropdownOpen(serverOpts.length > 0);
        }
      } catch {
        const serverOpts = await fetchServerFallback(trimmed);
        if (!cancelled) {
          setOptions(serverOpts);
          setDropdownOpen(serverOpts.length > 0);
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, placesLib, biasCenter.lat, biasCenter.lng, fetchServerFallback]);

  const handleSelectOption = async (opt: SearchOption) => {
    setDropdownOpen(false);
    if (opt.serverResult) {
      setQuery(opt.serverResult.formattedAddress);
      onSelectLocation(opt.serverResult.coords, opt.serverResult.formattedAddress);
      return;
    }
    if (opt.sdkSuggestion?.placePrediction) {
      try {
        const place = opt.sdkSuggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location'],
        });
        resetSession();
        if (place.location) {
          const coords: Coordinates = {
            lat: Number(place.location.lat().toFixed(6)),
            lng: Number(place.location.lng().toFixed(6)),
          };
          const label =
            cleanPlaceLabel(place.displayName, place.formattedAddress) || opt.primary;
          setQuery(label);
          onSelectLocation(coords, label);
          return;
        }
      } catch {
        // Fallback to server search for selected suggestion text
        const text = opt.secondary ? `${opt.primary}, ${opt.secondary}` : opt.primary;
        const fallbackOpts = await fetchServerFallback(text);
        if (fallbackOpts[0]?.serverResult) {
          setQuery(fallbackOpts[0].serverResult.formattedAddress);
          onSelectLocation(
            fallbackOpts[0].serverResult.coords,
            fallbackOpts[0].serverResult.formattedAddress
          );
        }
      }
    }
  };

  const handleManualSearchSubmit = async () => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    setSearching(true);
    if (options[0]) {
      await handleSelectOption(options[0]);
      setSearching(false);
      return;
    }
    const serverOpts = await fetchServerFallback(trimmed);
    setSearching(false);
    if (serverOpts.length === 1 && serverOpts[0].serverResult) {
      setQuery(serverOpts[0].serverResult.formattedAddress);
      onSelectLocation(serverOpts[0].serverResult.coords, serverOpts[0].serverResult.formattedAddress);
      setDropdownOpen(false);
    } else if (serverOpts.length > 0) {
      setOptions(serverOpts);
      setDropdownOpen(true);
    }
  };

  return (
    <div ref={containerRef} className="relative z-30 border-b border-[#E5E2DC] bg-[#FAF9F6] px-3 py-2">
      <div className="flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-2.5 py-1.5 focus-within:border-[#D94E28]">
        <Search className="h-3.5 w-3.5 text-[#8C877E] shrink-0" />
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!dropdownOpen) setDropdownOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleManualSearchSubmit();
            }
          }}
          placeholder="Buscar lugar en Google Maps (ej. Cervantes centro, barrio, comercio...)"
          className="w-full bg-transparent text-xs text-[#171614] placeholder:text-[#8C877E] focus:outline-none"
        />
        {searching && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D94E28] shrink-0" />}
        {query && !searching && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setOptions([]);
              setDropdownOpen(false);
              resetSession();
            }}
            aria-label="Limpiar búsqueda"
            className="rounded p-0.5 text-[#8C877E] hover:text-[#171614]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {dropdownOpen && options.length > 0 && (
        <ul className="absolute left-3 right-3 top-full mt-1 max-h-52 overflow-y-auto rounded-xl border border-[#E5E2DC] bg-white shadow-xl divide-y divide-[#F0EDE7]">
          {options.map((opt) => (
            <li key={opt.id}>
              <button
                type="button"
                onClick={() => void handleSelectOption(opt)}
                className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-[#FFF5F2] transition-colors"
              >
                <MapPin className="mt-0.5 h-3.5 w-3.5 text-[#D94E28] shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#171614] truncate">{opt.primary}</p>
                  {opt.secondary && (
                    <p className="text-[11px] text-[#5C5852] truncate">{opt.secondary}</p>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

interface MapOverlaysProps {
  restaurantCoords: Coordinates;
  customerCoords?: Coordinates;
  driverCoords?: Coordinates;
  gpsAccuracyMeters?: number | null;
  interactiveMode: 'pick_customer' | 'move_driver' | 'readonly' | 'edit_zone';
  showRoute: boolean;
  onRouteInfo?: (info: RouteInfo | null) => void;
}

const MapOverlays: React.FC<MapOverlaysProps> = ({
  restaurantCoords,
  customerCoords,
  driverCoords,
  gpsAccuracyMeters,
  interactiveMode,
  showRoute,
  onRouteInfo,
}) => {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const coreLib = useMapsLibrary('core');
  const routesLib = useMapsLibrary('routes');

  interface MapPolylineLike {
    setMap: (map: unknown) => void;
    setOptions: (opts: { strokeColor?: string; strokeOpacity?: number; strokeWeight?: number }) => void;
  }

  const routePolylinesRef = useRef<MapPolylineLike[]>([]);
  const fallbackPolylineRef = useRef<MapPolylineLike | null>(null);
  const accuracyCircleRef = useRef<{ setMap: (m: unknown) => void } | null>(null);
  const lastQueryRef = useRef<{
    origin: Coordinates;
    dest: Coordinates;
    ts: number;
  } | null>(null);
  const hasFittedInitialBoundsRef = useRef(false);
  const onRouteInfoRef = useRef(onRouteInfo);
  onRouteInfoRef.current = onRouteInfo;

  // Auto-center on customer's exact location or fit driver + customer tracking bounds
  useEffect(() => {
    if (!map) return;

    if (interactiveMode === 'pick_customer' && customerCoords) {
      map.panTo(customerCoords);
      const targetZoom = gpsAccuracyMeters && gpsAccuracyMeters > 800 ? 15 : 17;
      const currentZoom = map.getZoom() ?? 0;
      if (currentZoom < 14 || Math.abs(currentZoom - targetZoom) > 2) {
        map.setZoom(targetZoom);
      }
      return;
    }

    if (driverCoords && customerCoords && coreLib) {
      const bounds = new coreLib.LatLngBounds();
      bounds.extend(driverCoords);
      bounds.extend(customerCoords);
      if (
        Math.abs(driverCoords.lat - customerCoords.lat) < 0.0005 &&
        Math.abs(driverCoords.lng - customerCoords.lng) < 0.0005
      ) {
        map.panTo(customerCoords);
        map.setZoom(16);
      } else {
        map.fitBounds(bounds, 56);
      }
      return;
    }

    if (interactiveMode === 'move_driver' && driverCoords) {
      map.panTo(driverCoords);
      const currentZoom = map.getZoom() ?? 0;
      if (currentZoom < 15) {
        map.setZoom(16);
      }
      return;
    }

    if (customerCoords) {
      map.panTo(customerCoords);
      map.setZoom(16);
    }
  }, [
    map,
    coreLib,
    customerCoords?.lat,
    customerCoords?.lng,
    driverCoords?.lat,
    driverCoords?.lng,
    interactiveMode,
  ]);

  // Draw real street route via Routes SDK (Route.computeRoutes) with geodesic fallback
  useEffect(() => {
    const clearPolylines = () => {
      routePolylinesRef.current.forEach((p) => p.setMap(null));
      routePolylinesRef.current = [];
      if (fallbackPolylineRef.current) {
        fallbackPolylineRef.current.setMap(null);
        fallbackPolylineRef.current = null;
      }
    };

    if (!map || !mapsLib || !customerCoords || (!showRoute && !driverCoords)) {
      clearPolylines();
      onRouteInfoRef.current?.(null);
      return;
    }

    const origin = driverCoords || restaurantCoords;
    const distKm = calculateDistanceKm(origin, customerCoords);

    // Avoid cross-country lines when testing remotely without an active driver
    if (!driverCoords && distKm > 80) {
      clearPolylines();
      onRouteInfoRef.current?.(null);
      return;
    }

    const strokeColor = driverCoords ? '#D94E28' : '#171614';
    const strokeOpacity = driverCoords ? 0.92 : 0.5;
    const strokeWeight = driverCoords ? 5 : 3;

    const emitEstimatedInfo = () => {
      const estMinutes = Math.max(2, Math.round((distKm / 28) * 60 + 2));
      onRouteInfoRef.current?.({
        distanceKm: distKm,
        durationMinutes: estMinutes,
        source: 'estimate',
      });
    };

    const drawGeodesicFallback = () => {
      if (fallbackPolylineRef.current) {
        fallbackPolylineRef.current.setMap(null);
      }
      const line = new mapsLib.Polyline({
        path: [origin, customerCoords],
        geodesic: true,
        strokeColor,
        strokeOpacity,
        strokeWeight,
      });
      line.setMap(map);
      fallbackPolylineRef.current = line;
      emitEstimatedInfo();
    };

    if (routePolylinesRef.current.length === 0) {
      drawGeodesicFallback();
    }

    if (!routesLib || !(routesLib as { Route?: unknown }).Route) {
      return () => {
        clearPolylines();
      };
    }

    const now = Date.now();
    const prev = lastQueryRef.current;
    if (prev && routePolylinesRef.current.length > 0) {
      const movedOrigin =
        Math.abs(prev.origin.lat - origin.lat) + Math.abs(prev.origin.lng - origin.lng);
      const movedDest =
        Math.abs(prev.dest.lat - customerCoords.lat) +
        Math.abs(prev.dest.lng - customerCoords.lng);
      const elapsed = now - prev.ts;
      if (movedOrigin < 0.0008 && movedDest < 0.0002 && elapsed < 15000) {
        return;
      }
    }

    let cancelled = false;
    lastQueryRef.current = { origin: { ...origin }, dest: { ...customerCoords }, ts: now };

    const RouteCls = (routesLib as unknown as {
      Route: {
        computeRoutes: (req: {
          origin: Coordinates;
          destination: Coordinates;
          travelMode: 'DRIVING';
          fields: string[];
        }) => Promise<{
          routes?: Array<{
            distanceMeters?: number;
            durationMillis?: number;
            viewport?: unknown;
            createPolylines: () => MapPolylineLike[];
          }>;
        }>;
      };
    }).Route;

    RouteCls.computeRoutes({
      origin,
      destination: customerCoords,
      travelMode: 'DRIVING',
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    })
      .then(({ routes }) => {
        if (cancelled || !routes || routes.length === 0) return;
        const primaryRoute = routes[0];
        const newPolylines = primaryRoute.createPolylines();
        if (!newPolylines || newPolylines.length === 0) return;

        clearPolylines();
        newPolylines.forEach((p) => {
          p.setOptions({
            strokeColor,
            strokeOpacity,
            strokeWeight,
          });
          p.setMap(map);
        });
        routePolylinesRef.current = newPolylines;

        if (!hasFittedInitialBoundsRef.current && primaryRoute.viewport) {
          hasFittedInitialBoundsRef.current = true;
          map.fitBounds(primaryRoute.viewport as Parameters<typeof map.fitBounds>[0], 48);
        }

        const routeDistKm =
          typeof primaryRoute.distanceMeters === 'number'
            ? Number((primaryRoute.distanceMeters / 1000).toFixed(2))
            : distKm;
        const routeMins =
          typeof primaryRoute.durationMillis === 'number'
            ? Math.max(1, Math.round(primaryRoute.durationMillis / 60000))
            : Math.max(2, Math.round((routeDistKm / 28) * 60 + 2));

        onRouteInfoRef.current?.({
          distanceKm: routeDistKm,
          durationMinutes: routeMins,
          source: 'routes_api',
        });
      })
      .catch(() => {
        if (!cancelled && routePolylinesRef.current.length === 0 && !fallbackPolylineRef.current) {
          drawGeodesicFallback();
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    map,
    mapsLib,
    routesLib,
    restaurantCoords.lat,
    restaurantCoords.lng,
    customerCoords?.lat,
    customerCoords?.lng,
    driverCoords?.lat,
    driverCoords?.lng,
    showRoute,
  ]);

  // Show subtle accuracy radius circle when browser GPS/Wi-Fi uncertainty > 120m
  useEffect(() => {
    if (accuracyCircleRef.current) {
      accuracyCircleRef.current.setMap(null);
      accuracyCircleRef.current = null;
    }
    if (
      !map ||
      !mapsLib ||
      interactiveMode !== 'pick_customer' ||
      !customerCoords ||
      !gpsAccuracyMeters ||
      gpsAccuracyMeters <= 120
    ) {
      return;
    }

    const CircleCtor = (mapsLib as unknown as {
      Circle?: new (opts: {
        map: unknown;
        center: Coordinates;
        radius: number;
        strokeColor: string;
        strokeOpacity: number;
        strokeWeight: number;
        fillColor: string;
        fillOpacity: number;
        clickable: boolean;
      }) => { setMap: (m: unknown) => void };
    }).Circle;

    if (!CircleCtor) return;
    accuracyCircleRef.current = new CircleCtor({
      map,
      center: customerCoords,
      radius: Math.min(gpsAccuracyMeters, 3000),
      strokeColor: '#D94E28',
      strokeOpacity: 0.45,
      strokeWeight: 1.5,
      fillColor: '#D94E28',
      fillOpacity: 0.08,
      clickable: false,
    });

    return () => {
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.setMap(null);
        accuracyCircleRef.current = null;
      }
    };
  }, [map, mapsLib, interactiveMode, customerCoords?.lat, customerCoords?.lng, gpsAccuracyMeters]);

  useEffect(() => {
    return () => {
      routePolylinesRef.current.forEach((p) => p.setMap(null));
      routePolylinesRef.current = [];
      if (fallbackPolylineRef.current) {
        fallbackPolylineRef.current.setMap(null);
        fallbackPolylineRef.current = null;
      }
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.setMap(null);
        accuracyCircleRef.current = null;
      }
    };
  }, []);

  return null;
};

interface DeliveryZonesOverlayProps {
  zones?: DeliveryZone[];
}

const DeliveryZonesOverlay: React.FC<DeliveryZonesOverlayProps> = ({ zones }) => {
  const map = useMap();
  useEffect(() => {
    const gMaps = (window as unknown as { google?: { maps?: Record<string, any> } }).google?.maps;
    if (!map || !zones || !gMaps) return;
    const overlays: Array<any> = [];
    zones.forEach((z) => {
      const color = z.color || '#3B82F6';
      if (z.shapeType === 'polygon' && z.polygonPoints && z.polygonPoints.length >= 3) {
        const poly = new gMaps.Polygon({
          paths: z.polygonPoints.map((p: Coordinates) => ({ lat: p.lat, lng: p.lng })),
          strokeColor: color,
          strokeOpacity: 0.85,
          strokeWeight: 2,
          fillColor: color,
          fillOpacity: 0.25,
          map,
        });
        overlays.push(poly);
      } else {
        const circle = new gMaps.Circle({
          center: { lat: z.center.lat, lng: z.center.lng },
          radius: (z.radiusKm || 1) * 1000,
          strokeColor: color,
          strokeOpacity: 0.85,
          strokeWeight: 2,
          fillColor: color,
          fillOpacity: 0.2,
          map,
        });
        overlays.push(circle);
      }
    });
    return () => {
      overlays.forEach((o) => o.setMap(null));
    };
  }, [map, zones]);
  return null;
};

interface InnerGoogleMapProps extends InteractiveMapProps {
  apiKey: string;
}

const InnerGoogleMap: React.FC<InnerGoogleMapProps> = ({
  restaurantCoords = RESTAURANT_COORDS,
  customerCoords,
  driverCoords,
  interactiveMode = 'readonly',
  onPickCoords,
  onRecenterGps,
  gpsLocating = false,
  gpsAccuracyMeters,
  gpsNotice,
  enableSearch = interactiveMode === 'pick_customer',
  showRoute = false,
  liveTrackingBadge = false,
  onRouteInfo,
  heightClass = 'h-72',
  customerLabel = 'Tu ubicación',
  driverLabel = 'Motorizado',
  deliveryZones,
  selectedEditingZone,
  onUpdatePolygonPoint,
}) => {
  const status = useApiLoadingStatus();
  const focusCenter = customerCoords || driverCoords || restaurantCoords;

  const handleMapClick = async (ev: MapMouseEvent) => {
    if (interactiveMode === 'readonly' || !onPickCoords) return;
    const latLng = ev.detail.latLng;
    if (!latLng) return;

    const clickedCoords: Coordinates = {
      lat: Number(latLng.lat.toFixed(6)),
      lng: Number(latLng.lng.toFixed(6)),
    };

    if (interactiveMode === 'edit_zone') {
      onPickCoords(clickedCoords);
      return;
    }

    const clickedPlaceId = ev.detail.placeId;
    if (clickedPlaceId && interactiveMode === 'pick_customer') {
      // Stop Google Maps default InfoWindow popup so the customer selects the place cleanly in 1 tap
      ev.stop();
      try {
        const res = await fetch(`/api/geocode/place?placeId=${encodeURIComponent(clickedPlaceId)}`);
        if (res.ok) {
          const json = (await res.json()) as {
            formattedAddress?: string;
            coords?: Coordinates;
          };
          if (json.formattedAddress) {
            onPickCoords(json.coords || clickedCoords, json.formattedAddress);
            return;
          }
        }
      } catch {
        // Fall through to standard reverse geocode on clickedCoords
      }
    }

    onPickCoords(clickedCoords);
  };

  return (
    <div className="flex flex-col w-full overflow-hidden rounded-xl border border-[#E5E2DC] bg-[#ECEAE4] select-none">
      {enableSearch && onPickCoords && (
        <PlaceSearchBar
          biasCenter={restaurantCoords}
          onSelectLocation={(coords, label) => onPickCoords(coords, label)}
        />
      )}

      <div className={`relative w-full ${heightClass}`}>
        {status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE ? (
          <div className="flex h-full w-full flex-col items-center justify-center bg-[#F3F1EC] p-4 text-center space-y-2">
            <MapPin className="h-6 w-6 text-[#D94E28]" />
            <p className="text-xs font-semibold text-[#171614]">
              No se pudo cargar el mapa interactivo en este momento.
            </p>
            {(driverCoords || customerCoords) && (
              <p className="font-mono text-[11px] text-[#5C5852] tabular-nums">
                Coordenadas:{' '}
                {(driverCoords || customerCoords)!.lat.toFixed(5)},{' '}
                {(driverCoords || customerCoords)!.lng.toFixed(5)}
              </p>
            )}
            <div className="flex items-center gap-2 pt-1">
              {onRecenterGps && (
                <button
                  type="button"
                  onClick={onRecenterGps}
                  className="flex items-center gap-1 rounded-lg bg-[#171614] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  Actualizar GPS
                </button>
              )}
              {customerCoords && (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${customerCoords.lat},${customerCoords.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 rounded-lg border border-[#E5E2DC] bg-white px-3 py-1.5 text-xs font-semibold text-[#171614]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir punto
                </a>
              )}
            </div>
          </div>
        ) : (
          <>
            <GoogleMap
              mapId="DEMO_MAP_ID"
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              defaultCenter={focusCenter}
              defaultZoom={interactiveMode === 'pick_customer' ? 17 : 15}
              gestureHandling="greedy"
              streetViewControl={false}
              mapTypeControl={false}
              fullscreenControl={false}
              onClick={handleMapClick}
              style={{ width: '100%', height: '100%' }}
            >
              <MapOverlays
                restaurantCoords={restaurantCoords}
                customerCoords={customerCoords}
                driverCoords={driverCoords}
                gpsAccuracyMeters={gpsAccuracyMeters}
                interactiveMode={interactiveMode}
                showRoute={showRoute}
                onRouteInfo={onRouteInfo}
              />

              <DeliveryZonesOverlay zones={deliveryZones} />

              {/* Draggable Polygon Vertex Markers when editing a zone */}
              {interactiveMode === 'edit_zone' &&
                selectedEditingZone?.shapeType === 'polygon' &&
                (selectedEditingZone.polygonPoints || []).map((pt, pIdx) => (
                  <AdvancedMarker
                    key={`vertex_${pIdx}`}
                    position={pt}
                    zIndex={50}
                    draggable={true}
                    onDragEnd={(e) => {
                      if (!onUpdatePolygonPoint || !e.latLng) return;
                      onUpdatePolygonPoint(pIdx, {
                        lat: Number(e.latLng.lat().toFixed(6)),
                        lng: Number(e.latLng.lng().toFixed(6)),
                      });
                    }}
                    title={`Vértice ${pIdx + 1}: Arrastra para reposicionar`}
                  >
                    <div className="flex flex-col items-center group">
                      <span className="mb-0.5 rounded bg-[#171614] px-1.5 py-0.2 text-[9px] font-bold text-white shadow whitespace-nowrap">
                        P{pIdx + 1}
                      </span>
                      <div className="flex h-5 w-5 items-center justify-center rounded-full bg-[#D94E28] text-white shadow-md ring-2 ring-white cursor-grab active:cursor-grabbing hover:scale-110 transition-transform">
                        <span className="text-[10px] font-bold">·</span>
                      </div>
                    </div>
                  </AdvancedMarker>
                ))}

              {/* Restaurant pin (anchored accurately at pointer tip) */}
              <AdvancedMarker
                position={restaurantCoords}
                zIndex={20}
                title="Pollo Frito Sabor Cervanteño"
              >
                <div className="flex flex-col items-center">
                  <span className="mb-0.5 rounded bg-[#171614] px-1.5 py-0.5 text-[10px] font-semibold text-white shadow whitespace-nowrap">
                    Local
                  </span>
                  <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#171614] text-white shadow-md ring-2 ring-white">
                    <Store className="h-3.5 w-3.5" />
                  </div>
                  <div className="-mt-1 h-2 w-2 rotate-45 bg-[#171614] ring-1 ring-white" />
                </div>
              </AdvancedMarker>

              {/* Customer live / selected pin (anchored accurately at bottom pointer tip) */}
              {customerCoords && (
                <AdvancedMarker
                  position={customerCoords}
                  zIndex={30}
                  title={customerLabel}
                  draggable={interactiveMode === 'pick_customer'}
                  onDragEnd={(e) => {
                    if (!onPickCoords || !e.latLng) return;
                    onPickCoords({
                      lat: Number(e.latLng.lat().toFixed(6)),
                      lng: Number(e.latLng.lng().toFixed(6)),
                    });
                  }}
                >
                  <div className="flex flex-col items-center">
                    <span className="mb-0.5 rounded bg-[#D94E28] px-2 py-0.5 text-[10px] font-semibold text-white shadow whitespace-nowrap">
                      {customerLabel}
                    </span>
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#D94E28] text-white shadow-lg ring-2 ring-white">
                      <MapPin className="h-4 w-4" />
                    </div>
                    <div className="-mt-1 h-2.5 w-2.5 rotate-45 bg-[#D94E28] ring-1 ring-white" />
                  </div>
                </AdvancedMarker>
              )}

              {/* Driver live GPS pin */}
              {driverCoords && (
                <AdvancedMarker
                  position={driverCoords}
                  zIndex={40}
                  title={driverLabel}
                  draggable={interactiveMode === 'move_driver'}
                  onDragEnd={(e) => {
                    if (!onPickCoords || !e.latLng) return;
                    onPickCoords({
                      lat: Number(e.latLng.lat().toFixed(6)),
                      lng: Number(e.latLng.lng().toFixed(6)),
                    });
                  }}
                >
                  <div className="flex flex-col items-center">
                    <span className="mb-0.5 rounded bg-[#15803D] px-2 py-0.5 text-[10px] font-semibold text-white shadow whitespace-nowrap">
                      {driverLabel}
                    </span>
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#15803D] text-white shadow-lg ring-2 ring-white">
                      <Bike className="h-4 w-4" />
                    </div>
                    <div className="-mt-1 h-2.5 w-2.5 rotate-45 bg-[#15803D] ring-1 ring-white" />
                  </div>
                </AdvancedMarker>
              )}
            </GoogleMap>

            {/* Top-left live GPS status badge during Express delivery tracking */}
            {liveTrackingBadge && driverCoords && (
              <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5 rounded-lg bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-[#15803D] border border-[#BBF7D0] shadow-md">
                <span className="h-2 w-2 rounded-full bg-[#15803D] animate-pulse" />
                <span>GPS en vivo</span>
              </div>
            )}

            {/* Top-right GPS recenter action */}
            {onRecenterGps && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRecenterGps();
                }}
                disabled={gpsLocating}
                className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1.5 rounded-lg bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-[#171614] border border-[#E5E2DC] shadow-md hover:bg-[#FFF5F2] hover:text-[#D94E28] disabled:opacity-70"
              >
                {gpsLocating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D94E28]" />
                ) : (
                  <Crosshair className="h-3.5 w-3.5 text-[#D94E28]" />
                )}
                <span>{gpsLocating ? 'Ubicando...' : 'Mi ubicación'}</span>
              </button>
            )}

            {/* Bottom-left helper banner */}
            {interactiveMode !== 'readonly' && (
              <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 flex items-center gap-1.5 rounded-md bg-white/95 px-2.5 py-1 text-[11px] font-medium text-[#171614] border border-[#E5E2DC] shadow-sm">
                <Navigation className="h-3 w-3 text-[#D94E28] shrink-0" />
                <span>
                  {interactiveMode === 'pick_customer'
                    ? 'Toca el mapa o mueve el pin rojo para ajustar'
                    : interactiveMode === 'edit_zone'
                    ? 'Toca el mapa para añadir vértice o mover centro de la zona seleccionada'
                    : 'Toca o arrastra el pin verde para actualizar tu ruta GPS'}
                </span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Inline GPS status / accuracy notice (never covers drawer CTA buttons) */}
      {gpsNotice && (
        <div
          className={`flex items-center gap-1.5 border-t px-3 py-1.5 text-[11px] font-medium ${
            gpsNotice.tone === 'warning'
              ? 'border-[#FED7AA] bg-[#FFFBEB] text-[#9A3412]'
              : gpsNotice.tone === 'success'
              ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]'
              : 'border-[#E5E2DC] bg-[#FAF9F6] text-[#5C5852]'
          }`}
        >
          {gpsNotice.tone === 'warning' ? (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
          ) : (
            <MapPin className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>{gpsNotice.message}</span>
        </div>
      )}
    </div>
  );
};

export const InteractiveMap: React.FC<InteractiveMapProps> = (props) => {
  const { heightClass = 'h-72' } = props;
  const [apiKey, setApiKey] = useState<string>(
    () => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || ''
  );
  const [keyResolved, setKeyResolved] = useState<boolean>(() =>
    Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY)
  );

  useEffect(() => {
    if (keyResolved) return;
    let mounted = true;
    resolveMapsApiKey().then((k) => {
      if (mounted) {
        setApiKey(k);
        setKeyResolved(true);
      }
    });
    return () => {
      mounted = false;
    };
  }, [keyResolved]);

  if (!keyResolved) {
    return (
      <div
        className={`relative w-full ${heightClass} overflow-hidden rounded-xl border border-[#E5E2DC] bg-[#ECEAE4] flex items-center justify-center gap-2 text-xs text-[#5C5852]`}
      >
        <Loader2 className="h-4 w-4 animate-spin text-[#D94E28]" />
        <span>Cargando mapa interactivo...</span>
      </div>
    );
  }

  if (!apiKey) {
    return (
      <div
        className={`relative w-full ${heightClass} overflow-hidden rounded-xl border border-[#E5E2DC] bg-[#F3F1EC] flex flex-col items-center justify-center p-4 text-center space-y-2`}
      >
        <MapPin className="h-6 w-6 text-[#D94E28]" />
        <p className="text-xs font-semibold text-[#171614]">
          Configuración de Google Maps pendiente
        </p>
        {props.customerCoords && (
          <p className="font-mono text-[11px] text-[#5C5852] tabular-nums">
            GPS actual: {props.customerCoords.lat.toFixed(5)},{' '}
            {props.customerCoords.lng.toFixed(5)}
          </p>
        )}
        {props.onRecenterGps && (
          <button
            type="button"
            onClick={props.onRecenterGps}
            className="flex items-center gap-1 rounded-lg bg-[#171614] px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Crosshair className="h-3.5 w-3.5" />
            Detectar mi GPS
          </button>
        )}
      </div>
    );
  }

  return (
    <APIProvider
      apiKey={apiKey}
      language="es"
      region="CR"
      libraries={['marker', 'routes', 'places']}
    >
      <InnerGoogleMap {...props} apiKey={apiKey} />
    </APIProvider>
  );
};
