import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  AppModule,
  AppReleaseInfo,
  Coordinates,
  DeliveryPricingConfig,
  DeliveryQuote,
  DeliveryZone,
  DaySchedule,
  RestaurantSchedule,
  Order,
  OrderLineItem,
  OrderStatus,
  MenuCategory,
  MenuItem,
  MenuModifier,
  Driver,
  DriverShiftClosure,
  PromotionMessage,
  PromoBenefitType,
  SupportMessage,
  PWA_APP_CATALOG,
  DEFAULT_DELIVERY_PRICING,
  DEFAULT_DELIVERY_ZONES,
  DEFAULT_RESTAURANT_SCHEDULE,
  calculateDistanceKm,
  calculateDeliveryFee,
  estimateRoadDistanceKm,
  isWithinDeliveryCoverage,
  isPointInPolygon,
  getOrderCode,
  getLocalBusinessDateKey,
  evaluatePromotionForCart,
  evaluateScheduleForMode,
  RESTAURANT_COORDS,
} from './src/types.ts';
import {
  loadState,
  saveState,
  getNextOrderNumber,
  loadAttachedBackup,
  parsePosBackupPayload,
  RawPosBackup,
} from './server/store.ts';
import { dispatchThermalPrint } from './server/escpos.ts';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  function broadcast(type: string, payload: unknown) {
    const message = JSON.stringify({ type, payload, ts: Date.now() });
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    });
  }

  wss.on('connection', (ws) => {
    const state = loadState();
    ws.send(JSON.stringify({ type: 'sync:full', payload: state, ts: Date.now() }));

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'driver:location' && msg.payload?.coords) {
          const lat = Number(msg.payload.coords.lat);
          const lng = Number(msg.payload.coords.lng);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

          const state = loadState();
          const coords = { lat, lng };
          const targetDriverId: string | undefined = msg.payload.driverId;
          const targetOrderId: string | undefined = msg.payload.orderId;
          const now = new Date().toISOString();
          const updatedOrderIds = new Set<string>();

          let resolvedDriverId = targetDriverId;

          if (targetOrderId) {
            const order = state.orders.find((o) => o.id === targetOrderId);
            if (order) {
              order.driverCoords = { ...coords };
              order.updatedAt = now;
              updatedOrderIds.add(order.id);
              if (!resolvedDriverId && order.driverId) {
                resolvedDriverId = order.driverId;
              }
            }
          }

          if (resolvedDriverId) {
            const driver = state.drivers.find((d) => d.id === resolvedDriverId);
            if (driver) {
              driver.coords = { ...coords };
            }
            state.orders.forEach((o) => {
              if (o.status === 'EN_CAMINO' && o.driverId === resolvedDriverId) {
                o.driverCoords = { ...coords };
                o.updatedAt = now;
                updatedOrderIds.add(o.id);
              }
            });
          }

          saveState(state);
          if (resolvedDriverId) {
            broadcast('driver:location', { driverId: resolvedDriverId, coords });
          }
          updatedOrderIds.forEach((oid) => {
            broadcast('order:location', {
              orderId: oid,
              driverId: resolvedDriverId,
              coords,
            });
          });
        }
      } catch (err) {
        console.error('WS message parse error:', err);
      }
    });
  });

  // Bootstrap full state
  app.get('/api/bootstrap', (_req, res) => {
    res.json(loadState());
  });

  // Expose Google Maps public JS API key configured in runtime env
  app.get('/api/maps/config', (_req, res) => {
    const apiKey = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
    res.json({ apiKey });
  });

  const PLUS_CODE_PREFIX_RE =
    /^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}(?:,\s*|\s+)?/i;
  const NATIONAL_HIGHWAY_RE = /^ruta\s+nacional/i;

  function dedupeParts(parts: Array<string | undefined | null>): string[] {
    const out: string[] = [];
    for (const raw of parts) {
      const cleaned = (raw || '').replace(/^Provincia de\s+/i, '').trim();
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      const alreadyIncluded = out.some(
        (existing) =>
          existing.toLowerCase() === lower ||
          existing.toLowerCase().includes(lower) ||
          lower.includes(existing.toLowerCase())
      );
      if (!alreadyIncluded) {
        out.push(cleaned);
      }
    }
    return out;
  }

  function joinGooglePlaceAndLocality(placeName: string, localityParts: string[]): string {
    return dedupeParts([placeName, ...localityParts]).join(', ');
  }

  interface NearbyGooglePlace {
    placeId: string;
    name: string;
    formattedAddress: string;
    distanceMeters: number;
    coords: { lat: number; lng: number };
    isArea?: boolean;
  }

  // Server-side Reverse Geocoding Proxy (uses Google Maps Places Nearby + Geocoding Address Descriptors)
  app.get('/api/geocode/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return res.status(400).json({ error: 'Coordenadas inválidas para geocodificación inversa.' });
    }

    const pinCoords = { lat, lng };
    const apiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';

    if (apiKey) {
      try {
        const v3Url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
        v3Url.searchParams.set('latlng', `${lat},${lng}`);
        v3Url.searchParams.set('language', 'es');
        v3Url.searchParams.set('extra_computations', 'ADDRESS_DESCRIPTORS');
        v3Url.searchParams.set('key', apiKey);

        const [geoResult, nearbyResult] = await Promise.allSettled([
          fetch(v3Url.toString()).then((r) => (r.ok ? r.json() : null)),
          fetch('https://places.googleapis.com/v1/places:searchNearby', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Goog-Api-Key': apiKey,
              'X-Goog-FieldMask':
                'places.id,places.displayName,places.formattedAddress,places.shortFormattedAddress,places.location,places.types',
              'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
            },
            body: JSON.stringify({
              languageCode: 'es',
              regionCode: 'CR',
              maxResultCount: 6,
              rankPreference: 'DISTANCE',
              locationRestriction: {
                circle: {
                  center: { latitude: lat, longitude: lng },
                  radius: 220,
                },
              },
            }),
          }).then((r) => (r.ok ? r.json() : null)),
        ]);

        const v3Json = (geoResult.status === 'fulfilled' ? geoResult.value : null) as {
          status?: string;
          results?: Array<{
            formatted_address?: string;
            place_id?: string;
            types?: string[];
            address_components?: Array<{
              long_name?: string;
              short_name?: string;
              types?: string[];
            }>;
          }>;
          address_descriptor?: {
            areas?: Array<{
              containment?: string;
              display_name?: { text?: string };
              place_id?: string;
            }>;
            landmarks?: Array<{
              display_name?: { text?: string };
              place_id?: string;
              straight_line_distance_meters?: number;
            }>;
          };
        } | null;

        const nbJson = (nearbyResult.status === 'fulfilled' ? nearbyResult.value : null) as {
          places?: Array<{
            id?: string;
            displayName?: { text?: string };
            formattedAddress?: string;
            shortFormattedAddress?: string;
            location?: { latitude?: number; longitude?: number };
            types?: string[];
          }>;
        } | null;

        // Extract real Google Maps administrative components (district = Birrisito/Cervantes, canton = Paraíso/Alvarado)
        const geoResults = v3Json?.status === 'OK' && Array.isArray(v3Json.results) ? v3Json.results : [];
        const allComponents = geoResults.flatMap((r) => r.address_components || []);
        const pickComp = (type: string) =>
          allComponents.find((c) => Array.isArray(c.types) && c.types.includes(type))?.long_name?.trim();

        const descriptorArea = v3Json?.address_descriptor?.areas?.find(
          (a) => a.display_name?.text && (a.containment === 'WITHIN' || a.containment === 'NEAR')
        )?.display_name?.text?.trim();

        const neighborhood =
          descriptorArea ||
          pickComp('neighborhood') ||
          pickComp('sublocality_level_1') ||
          pickComp('sublocality');
        const district = pickComp('administrative_area_level_3') || pickComp('locality');
        const canton = pickComp('administrative_area_level_2');
        const province = pickComp('administrative_area_level_1');
        const route = pickComp('route');

        const localityParts = dedupeParts([
          neighborhood,
          district,
          canton,
          !neighborhood || !district ? province : undefined,
        ]);

        // Build exact nearby Google Maps places sorted by distance
        const nearbyPlaces: NearbyGooglePlace[] = (nbJson?.places || [])
          .filter(
            (p) =>
              Boolean(p.displayName?.text) &&
              p.location?.latitude !== undefined &&
              p.location?.longitude !== undefined
          )
          .map((p) => {
            const pCoords = {
              lat: Number(p.location!.latitude!.toFixed(6)),
              lng: Number(p.location!.longitude!.toFixed(6)),
            };
            const distanceMeters = Math.round(calculateDistanceKm(pinCoords, pCoords) * 1000);
            const name = p.displayName!.text!.trim();
            return {
              placeId: p.id || `${pCoords.lat},${pCoords.lng}`,
              name,
              formattedAddress: joinGooglePlaceAndLocality(name, localityParts),
              distanceMeters,
              coords: pCoords,
            };
          })
          .sort((a, b) => a.distanceMeters - b.distanceMeters)
          .slice(0, 4);

        // Add clean area/district option (e.g. "La Huerta, Birrisito, Paraíso") as a 1-tap choice too
        const areaOnlyLabel = localityParts.join(', ');
        if (areaOnlyLabel) {
          nearbyPlaces.push({
            placeId: `area_${lat.toFixed(5)}_${lng.toFixed(5)}`,
            name: neighborhood && district ? `${neighborhood}, ${district}` : areaOnlyLabel,
            formattedAddress: areaOnlyLabel,
            distanceMeters: 0,
            coords: pinCoords,
            isArea: true,
          });
        }

        const closestPoi = nearbyPlaces.find((p) => !p.isArea);
        const topLandmark = v3Json?.address_descriptor?.landmarks?.[0];

        let formattedAddress = '';
        let placeId: string | undefined;

        if (closestPoi && closestPoi.distanceMeters <= 45) {
          // Pin is directly on/next to a named Google Maps place
          formattedAddress = closestPoi.formattedAddress;
          placeId = closestPoi.placeId;
        } else if (closestPoi && closestPoi.distanceMeters <= 180) {
          // Pin is right near a Google Maps place — use exact Google Maps reference
          formattedAddress = joinGooglePlaceAndLocality(
            `Cerca de ${closestPoi.name}`,
            localityParts
          );
          placeId = closestPoi.placeId;
        } else if (
          topLandmark?.display_name?.text &&
          (topLandmark.straight_line_distance_meters ?? 999) <= 220
        ) {
          formattedAddress = joinGooglePlaceAndLocality(
            `Cerca de ${topLandmark.display_name.text.trim()}`,
            localityParts
          );
          placeId = topLandmark.place_id;
        } else if (route && !NATIONAL_HIGHWAY_RE.test(route)) {
          formattedAddress = dedupeParts([route, ...localityParts]).join(', ');
        } else if (areaOnlyLabel) {
          formattedAddress = areaOnlyLabel;
        } else if (route) {
          formattedAddress = dedupeParts([route, district, canton, province]).join(', ');
        } else {
          const readable = geoResults.find(
            (r) =>
              r.formatted_address &&
              !r.types?.includes('plus_code') &&
              !PLUS_CODE_PREFIX_RE.test(r.formatted_address)
          );
          formattedAddress =
            readable?.formatted_address ||
            geoResults[0]?.formatted_address?.replace(PLUS_CODE_PREFIX_RE, '').trim() ||
            '';
          placeId = readable?.place_id || geoResults[0]?.place_id;
        }

        if (formattedAddress) {
          return res.json({
            formattedAddress,
            placeId,
            nearbyPlaces: nearbyPlaces.slice(0, 5),
            source: 'google_maps_places_and_geocoding',
          });
        }
      } catch {
        // Fall through to OSM Nominatim
      }
    }

    // Resilient open fallback if Google APIs fail
    try {
      const osmUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=es`;
      const osmRes = await fetch(osmUrl, {
        headers: { 'User-Agent': 'SaborCervantenoApp/1.0' },
      });
      if (osmRes.ok) {
        const osmJson = (await osmRes.json()) as {
          display_name?: string;
          address?: {
            road?: string;
            neighbourhood?: string;
            suburb?: string;
            village?: string;
            town?: string;
            city?: string;
            county?: string;
            province?: string;
            state?: string;
          };
        };
        const a = osmJson.address;
        const parts = dedupeParts([
          a?.road,
          a?.neighbourhood || a?.suburb,
          a?.village || a?.town || a?.city,
          a?.county,
          a?.province || a?.state,
        ]);
        const formattedAddress =
          parts.length >= 2 ? parts.join(', ') : osmJson.display_name || `${lat}, ${lng}`;
        return res.json({ formattedAddress, nearbyPlaces: [], source: 'osm_nominatim' });
      }
    } catch {
      // Ignore network fallback failure
    }

    return res.json({
      formattedAddress: `Ubicación GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
      nearbyPlaces: [],
      source: 'coords_fallback',
    });
  });

  // Server-side Place Details Proxy (resolves exact Google Maps POI name when tapping a label on the map)
  app.get('/api/geocode/place', async (req, res) => {
    const placeId = String(req.query.placeId || '').trim();
    if (!placeId) {
      return res.status(400).json({ error: 'placeId es obligatorio.' });
    }
    const apiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';
    if (!apiKey) {
      return res.status(404).json({ error: 'Google Maps API key no configurada.' });
    }

    try {
      const placeRes = await fetch(
        `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=es&regionCode=CR`,
        {
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask':
              'id,displayName,formattedAddress,shortFormattedAddress,location,addressComponents',
            'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
          },
        }
      );
      if (placeRes.ok) {
        const p = (await placeRes.json()) as {
          id?: string;
          displayName?: { text?: string };
          formattedAddress?: string;
          shortFormattedAddress?: string;
          location?: { latitude?: number; longitude?: number };
          addressComponents?: Array<{ longText?: string; types?: string[] }>;
        };
        const comps = p.addressComponents || [];
        const pickComp = (type: string) =>
          comps.find((c) => Array.isArray(c.types) && c.types.includes(type))?.longText?.trim();
        const name = (p.displayName?.text || '').trim();
        const district = pickComp('administrative_area_level_3') || pickComp('locality');
        const canton = pickComp('administrative_area_level_2');
        const neighborhood = pickComp('neighborhood') || pickComp('sublocality');
        const cleanFormatted = (p.formattedAddress || '').replace(PLUS_CODE_PREFIX_RE, '').trim();
        const formattedAddress =
          name && (neighborhood || district || canton)
            ? dedupeParts([name, neighborhood, district, canton]).join(', ')
            : dedupeParts([name, cleanFormatted]).join(', ');
        return res.json({
          placeId: p.id || placeId,
          name: name || formattedAddress,
          formattedAddress: formattedAddress || name,
          coords:
            p.location?.latitude !== undefined && p.location?.longitude !== undefined
              ? {
                  lat: Number(p.location.latitude.toFixed(6)),
                  lng: Number(p.location.longitude.toFixed(6)),
                }
              : undefined,
        });
      }
    } catch {
      // Ignore error
    }
    return res.status(404).json({ error: 'No se pudo obtener el lugar de Google Maps.' });
  });

  // Server-side Places & Address Forward Search Proxy (biased to Cervantes / Cartago)
  app.get('/api/geocode/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      return res.json({ results: [] });
    }

    const state = loadState();
    const biasCenter = state.restaurantCoords || RESTAURANT_COORDS;
    const apiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';

    if (apiKey) {
      try {
        const placesRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask':
              'places.id,places.displayName,places.formattedAddress,places.location',
            'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
          },
          body: JSON.stringify({
            textQuery: q,
            languageCode: 'es',
            regionCode: 'CR',
            maxResultCount: 6,
            locationBias: {
              circle: {
                center: { latitude: biasCenter.lat, longitude: biasCenter.lng },
                radius: 25000,
              },
            },
          }),
        });

        if (placesRes.ok) {
          const placesJson = (await placesRes.json()) as {
            places?: Array<{
              id?: string;
              displayName?: { text?: string };
              formattedAddress?: string;
              location?: { latitude?: number; longitude?: number };
            }>;
          };
          const mapped = (placesJson.places || [])
            .filter((p) => p.location?.latitude !== undefined && p.location?.longitude !== undefined)
            .map((p) => {
              const name = p.displayName?.text || '';
              const formatted = (p.formattedAddress || '').replace(PLUS_CODE_PREFIX_RE, '').trim();
              const label =
                name && formatted && !formatted.toLowerCase().startsWith(name.toLowerCase())
                  ? `${name}, ${formatted}`
                  : formatted || name;
              return {
                placeId: p.id || `${p.location!.latitude},${p.location!.longitude}`,
                name: name || formatted,
                formattedAddress: label,
                coords: {
                  lat: Number(p.location!.latitude!.toFixed(6)),
                  lng: Number(p.location!.longitude!.toFixed(6)),
                },
              };
            });
          if (mapped.length > 0) {
            return res.json({ results: mapped, source: 'google_places_text_search' });
          }
        }
      } catch {
        // Fall through to Geocoding v3 / Nominatim
      }

      try {
        const v3Url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
        v3Url.searchParams.set('address', `${q}, Costa Rica`);
        v3Url.searchParams.set('language', 'es');
        v3Url.searchParams.set('region', 'cr');
        v3Url.searchParams.set('key', apiKey);
        const v3Res = await fetch(v3Url.toString());
        if (v3Res.ok) {
          const v3Json = (await v3Res.json()) as {
            status?: string;
            results?: Array<{
              place_id?: string;
              formatted_address?: string;
              geometry?: { location?: { lat: number; lng: number } };
            }>;
          };
          if (v3Json.status === 'OK' && Array.isArray(v3Json.results) && v3Json.results.length > 0) {
            return res.json({
              results: v3Json.results
                .filter((r) => r.geometry?.location)
                .slice(0, 6)
                .map((r) => ({
                  placeId: r.place_id || r.formatted_address || q,
                  name: r.formatted_address || q,
                  formattedAddress: (r.formatted_address || q)
                    .replace(PLUS_CODE_PREFIX_RE, '')
                    .trim(),
                  coords: {
                    lat: Number(r.geometry!.location!.lat.toFixed(6)),
                    lng: Number(r.geometry!.location!.lng.toFixed(6)),
                  },
                })),
              source: 'google_geocoding_v3',
            });
          }
        }
      } catch {
        // Fall through to OSM
      }
    }

    try {
      const osmUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=cr&limit=6&accept-language=es&q=${encodeURIComponent(
        q
      )}`;
      const osmRes = await fetch(osmUrl, {
        headers: { 'User-Agent': 'SaborCervantenoApp/1.0' },
      });
      if (osmRes.ok) {
        const osmList = (await osmRes.json()) as Array<{
          place_id?: number;
          display_name?: string;
          lat?: string;
          lon?: string;
        }>;
        return res.json({
          results: osmList
            .filter((item) => item.lat && item.lon)
            .map((item) => ({
              placeId: String(item.place_id || item.display_name || q),
              name: item.display_name || q,
              formattedAddress: item.display_name || q,
              coords: {
                lat: Number(Number(item.lat).toFixed(6)),
                lng: Number(Number(item.lon).toFixed(6)),
              },
            })),
          source: 'osm_nominatim',
        });
      }
    } catch {
      // Ignore network failure
    }

    return res.json({ results: [] });
  });

  // Save customer contact & delivery profile persistently
  app.patch('/api/customer/profile', (req, res) => {
    const state = loadState();
    const b = req.body || {};
    state.customerProfile = {
      ...state.customerProfile,
      name: b.name !== undefined ? String(b.name).trim() : state.customerProfile.name,
      phone: b.phone !== undefined ? String(b.phone).trim() : state.customerProfile.phone,
      email: b.email !== undefined ? String(b.email).trim() : state.customerProfile.email,
      address: b.address !== undefined ? String(b.address).trim() : state.customerProfile.address,
      reference: b.reference !== undefined ? String(b.reference).trim() : state.customerProfile.reference,
      coords:
        b.coords && typeof b.coords.lat === 'number' && typeof b.coords.lng === 'number'
          ? { lat: Number(b.coords.lat), lng: Number(b.coords.lng) }
          : state.customerProfile.coords,
      preferredMode:
        b.preferredMode === 'pickup' || b.preferredMode === 'express'
          ? b.preferredMode
          : state.customerProfile.preferredMode,
      preferredPayment: b.preferredPayment || state.customerProfile.preferredPayment,
    };
    saveState(state);
    broadcast('customer:profile', state.customerProfile);
    return res.json({ customerProfile: state.customerProfile });
  });

  // ============================================================================
  // GESTOR DE MENÚ: CATEGORIES CRUD
  // ============================================================================
  app.post('/api/categories', (req, res) => {
    const state = loadState();
    const { name, sortOrder, active, iconName } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'El nombre de la categoría es obligatorio.' });
    }

    const maxSort = state.categories.reduce((m, c) => Math.max(m, c.sortOrder), 0);
    const now = new Date().toISOString();
    const newCat: MenuCategory = {
      id: `cat-${Date.now()}`,
      name: String(name).trim().toUpperCase(),
      sortOrder: typeof sortOrder === 'number' ? sortOrder : maxSort + 1,
      iconName: iconName || 'Utensils',
      active: active !== undefined ? Boolean(active) : true,
      createdAt: now,
      updatedAt: now,
    };

    state.categories = [...state.categories, newCat].sort((a, b) => a.sortOrder - b.sortOrder);
    saveState(state);
    broadcast('categories:updated', state.categories);
    return res.status(201).json({ category: newCat, categories: state.categories });
  });

  app.patch('/api/categories/:id', (req, res) => {
    const state = loadState();
    const cat = state.categories.find((c) => c.id === req.params.id);
    if (!cat) return res.status(404).json({ error: 'Categoría no encontrada.' });

    const prevName = cat.name;
    if (req.body.name !== undefined && String(req.body.name).trim()) {
      cat.name = String(req.body.name).trim().toUpperCase();
    }
    if (req.body.sortOrder !== undefined) {
      cat.sortOrder = Number(req.body.sortOrder) || cat.sortOrder;
    }
    if (req.body.active !== undefined) {
      cat.active = Boolean(req.body.active);
    }
    if (req.body.iconName !== undefined) {
      cat.iconName = String(req.body.iconName);
    }
    cat.updatedAt = new Date().toISOString();

    state.categories.sort((a, b) => a.sortOrder - b.sortOrder);

    let menuChanged = false;
    if (cat.name !== prevName) {
      state.menu.forEach((item) => {
        if (item.categoryId === cat.id) {
          item.category = cat.name;
          menuChanged = true;
        }
      });
    }

    saveState(state);
    broadcast('categories:updated', state.categories);
    if (menuChanged) broadcast('menu:updated', state.menu);

    return res.json({ category: cat, categories: state.categories, menu: state.menu });
  });

  app.delete('/api/categories/:id', (req, res) => {
    const state = loadState();
    const cat = state.categories.find((c) => c.id === req.params.id);
    if (!cat) return res.status(404).json({ error: 'Categoría no encontrada.' });

    const assignedCount = state.menu.filter((m) => m.categoryId === cat.id).length;
    if (assignedCount > 0) {
      return res.status(409).json({
        error: `La categoría "${cat.name}" tiene ${assignedCount} productos asignados. Muévelos de categoría o elimínalos primero.`,
      });
    }

    state.categories = state.categories.filter((c) => c.id !== cat.id);
    saveState(state);
    broadcast('categories:updated', state.categories);
    return res.json({ ok: true, categories: state.categories });
  });

  // ============================================================================
  // GESTOR DE MENÚ: PRODUCTS CRUD + BACKUP IMPORT
  // ============================================================================
  app.post('/api/menu', (req, res) => {
    const state = loadState();
    const b = req.body;
    if (!b?.name || b.price === undefined || Number.isNaN(Number(b.price))) {
      return res.status(400).json({ error: 'Nombre y precio numérico son obligatorios.' });
    }

    const cat =
      state.categories.find((c) => c.id === b.categoryId) ||
      state.categories.find((c) => c.name.toLowerCase() === String(b.category || '').toLowerCase()) ||
      state.categories[0];

    if (!cat) {
      return res.status(400).json({ error: 'Crea primero una categoría para asignar el producto.' });
    }

    const price = Math.max(0, Number(b.price));
    const taxRate = b.taxRate !== undefined ? Number(b.taxRate) : 0.13;
    const netPrice = Number((price / (1 + taxRate)).toFixed(2));
    const taxAmount = Number((price - netPrice).toFixed(2));
    const modifiers: MenuModifier[] = Array.isArray(b.modifiers)
      ? b.modifiers
          .filter((m: { name?: string }) => m?.name && String(m.name).trim())
          .map((m: { id?: string; name: string; price?: number }, idx: number) => ({
            id: m.id || `mod-${Date.now()}-${idx}`,
            name: String(m.name).trim(),
            price: Number(m.price) || 0,
          }))
      : [];

    const newItem: MenuItem = {
      id: `prod-${Date.now()}`,
      posSku: String(b.posSku || b.sku || `POL-${Math.floor(100 + Math.random() * 899)}`).trim(),
      commercialCode: b.commercialCode ? String(b.commercialCode).trim() : undefined,
      cabysCode: b.cabysCode ? String(b.cabysCode).trim() : '6332000000000',
      name: String(b.name).trim(),
      description: String(b.description || '').trim(),
      categoryId: cat.id,
      category: cat.name,
      price,
      netPrice,
      taxRate,
      taxAmount,
      cost: b.cost !== undefined && b.cost !== '' ? Number(b.cost) : undefined,
      station: b.station || 'ALL',
      inventory: b.inventory !== undefined ? Number(b.inventory) : 100,
      image: b.image ? String(b.image) : undefined,
      active: b.active !== undefined ? Boolean(b.active) : true,
      available: b.available !== undefined ? Boolean(b.available) : true,
      prepMinutes: Number(b.prepMinutes) || 12,
      askModifiersOnSelection: modifiers.length > 0 ? Boolean(b.askModifiersOnSelection ?? true) : false,
      modifiers,
    };

    state.menu.push(newItem);
    const log = {
      id: `pos_${Date.now()}`,
      event: 'MENU_PRODUCT_CREATED',
      endpoint: '/api/menu',
      status: 'SINCRONIZADO' as const,
      payloadSummary: `${newItem.posSku} · ${newItem.name} (₡${newItem.price}) en ${newItem.category}`,
      createdAt: new Date().toISOString(),
    };
    state.posSyncLogs.unshift(log);
    saveState(state);

    broadcast('menu:updated', state.menu);
    broadcast('pos:log', log);
    return res.status(201).json({ item: newItem, menu: state.menu });
  });

  app.patch('/api/menu/:id', (req, res) => {
    const state = loadState();
    const item = state.menu.find((m) => m.id === req.params.id);
    if (!item) return res.status(404).json({ error: 'Producto no encontrado.' });

    const b = req.body;
    if (b.name !== undefined && String(b.name).trim()) item.name = String(b.name).trim();
    if (b.description !== undefined) item.description = String(b.description).trim();
    if (b.posSku !== undefined) item.posSku = String(b.posSku).trim();
    if (b.commercialCode !== undefined) item.commercialCode = String(b.commercialCode).trim() || undefined;
    if (b.cabysCode !== undefined) item.cabysCode = String(b.cabysCode).trim() || undefined;
    if (b.station !== undefined) item.station = String(b.station);
    if (b.inventory !== undefined) item.inventory = Number(b.inventory) || 0;
    if (b.prepMinutes !== undefined) item.prepMinutes = Math.max(1, Number(b.prepMinutes) || 12);
    if (b.cost !== undefined) item.cost = b.cost === '' || b.cost === null ? undefined : Number(b.cost);
    if (b.image !== undefined) item.image = b.image ? String(b.image) : undefined;
    if (b.active !== undefined) item.active = Boolean(b.active);
    if (b.available !== undefined) item.available = Boolean(b.available);
    if (b.askModifiersOnSelection !== undefined) {
      item.askModifiersOnSelection = Boolean(b.askModifiersOnSelection);
    }

    if (b.categoryId !== undefined) {
      const cat = state.categories.find((c) => c.id === b.categoryId);
      if (cat) {
        item.categoryId = cat.id;
        item.category = cat.name;
      }
    }

    if (b.price !== undefined || b.taxRate !== undefined) {
      const price = b.price !== undefined ? Math.max(0, Number(b.price)) : item.price;
      const taxRate = b.taxRate !== undefined ? Number(b.taxRate) : (item.taxRate ?? 0.13);
      item.price = price;
      item.taxRate = taxRate;
      item.netPrice = Number((price / (1 + taxRate)).toFixed(2));
      item.taxAmount = Number((price - item.netPrice).toFixed(2));
    }

    if (Array.isArray(b.modifiers)) {
      item.modifiers = b.modifiers
        .filter((m: { name?: string }) => m?.name && String(m.name).trim())
        .map((m: { id?: string; name: string; price?: number }, idx: number) => ({
          id: m.id || `mod-${Date.now()}-${idx}`,
          name: String(m.name).trim(),
          price: Number(m.price) || 0,
        }));
    }

    const log = {
      id: `pos_${Date.now()}`,
      event: 'MENU_PRODUCT_UPDATED',
      endpoint: `/api/menu/${item.id}`,
      status: 'SINCRONIZADO' as const,
      payloadSummary: `${item.posSku} · ${item.name} actualizado (₡${item.price})`,
      createdAt: new Date().toISOString(),
    };
    state.posSyncLogs.unshift(log);
    saveState(state);

    broadcast('menu:updated', state.menu);
    broadcast('pos:log', log);
    return res.json({ item, menu: state.menu });
  });

  app.delete('/api/menu/:id', (req, res) => {
    const state = loadState();
    const item = state.menu.find((m) => m.id === req.params.id);
    if (!item) return res.status(404).json({ error: 'Producto no encontrado.' });

    state.menu = state.menu.filter((m) => m.id !== item.id);
    const log = {
      id: `pos_${Date.now()}`,
      event: 'MENU_PRODUCT_DELETED',
      endpoint: `/api/menu/${item.id}`,
      status: 'SINCRONIZADO' as const,
      payloadSummary: `Eliminado: ${item.posSku} · ${item.name}`,
      createdAt: new Date().toISOString(),
    };
    state.posSyncLogs.unshift(log);
    saveState(state);

    broadcast('menu:updated', state.menu);
    broadcast('pos:log', log);
    return res.json({ ok: true, menu: state.menu });
  });

  app.post('/api/menu/import-backup', (req, res) => {
    const state = loadState();
    try {
      const parsed = req.body?.resetToAttached
        ? loadAttachedBackup()
        : parsePosBackupPayload(req.body as RawPosBackup);

      if (parsed.categories.length === 0 || parsed.menu.length === 0) {
        return res.status(400).json({
          error: 'El archivo JSON debe contener categorías y productos válidos del POS.',
        });
      }

      state.categories = parsed.categories;
      state.menu = parsed.menu;
      const log = {
        id: `pos_${Date.now()}`,
        event: req.body?.resetToAttached ? 'POS_BACKUP_RESTORED' : 'POS_BACKUP_IMPORTED',
        endpoint: '/api/menu/import-backup',
        status: 'SINCRONIZADO' as const,
        payloadSummary: `${parsed.categories.length} categorías y ${parsed.menu.length} productos cargados`,
        createdAt: new Date().toISOString(),
      };
      state.posSyncLogs.unshift(log);
      saveState(state);

      broadcast('categories:updated', state.categories);
      broadcast('menu:updated', state.menu);
      broadcast('pos:log', log);
      return res.json({ categories: state.categories, menu: state.menu, log });
    } catch {
      return res.status(400).json({ error: 'No se pudo procesar el respaldo JSON del menú.' });
    }
  });

  // Real road distance & automatic Express quote engine (Google Routes API + geodesic fallback)
  const routeQuoteCache = new Map<
    string,
    { distanceKm: number; straightLineKm: number; durationMinutes: number; source: 'routes_api' | 'estimate'; cachedAt: number }
  >();

  async function computeRealRoadDistance(
    origin: Coordinates,
    destination: Coordinates,
    config: DeliveryPricingConfig
  ): Promise<{
    distanceKm: number;
    straightLineKm: number;
    durationMinutes: number;
    source: 'routes_api' | 'estimate';
  }> {
    const straightLineKm = calculateDistanceKm(origin, destination);
    if (straightLineKm < 0.05) {
      return { distanceKm: 0.1, straightLineKm, durationMinutes: 2, source: 'estimate' };
    }

    const cacheKey = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}`;
    const cached = routeQuoteCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < 1000 * 60 * 30) {
      return {
        distanceKm: cached.distanceKm,
        straightLineKm: cached.straightLineKm,
        durationMinutes: cached.durationMinutes,
        source: cached.source,
      };
    }

    const apiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';
    if (apiKey) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      try {
        const resp = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration',
            'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
          },
          body: JSON.stringify({
            origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
            destination: {
              location: { latLng: { latitude: destination.lat, longitude: destination.lng } },
            },
            travelMode: 'DRIVE',
            routingPreference: 'TRAFFIC_UNAWARE',
          }),
        });
        clearTimeout(timeout);
        if (resp.ok) {
          const json = (await resp.json()) as {
            routes?: Array<{ distanceMeters?: number; duration?: string }>;
          };
          const primary = json.routes?.[0];
          if (primary && typeof primary.distanceMeters === 'number' && primary.distanceMeters > 0) {
            const distanceKm = Number((primary.distanceMeters / 1000).toFixed(2));
            const durationSec = Number(String(primary.duration || '').replace(/[^\d.]/g, '')) || 0;
            const durationMinutes =
              durationSec > 0
                ? Math.max(2, Math.round(durationSec / 60))
                : Math.max(2, Math.round((distanceKm / 28) * 60 + 2));
            const result = {
              distanceKm,
              straightLineKm,
              durationMinutes,
              source: 'routes_api' as const,
            };
            routeQuoteCache.set(cacheKey, { ...result, cachedAt: Date.now() });
            return result;
          }
        }
      } catch {
        clearTimeout(timeout);
      }
    }

    const fallbackKm = estimateRoadDistanceKm(origin, destination, config.roadFallbackFactor);
    const fallbackMins = Math.max(2, Math.round((fallbackKm / 28) * 60 + 2));
    return {
      distanceKm: fallbackKm,
      straightLineKm,
      durationMinutes: fallbackMins,
      source: 'estimate',
    };
  }

  app.get('/api/delivery/quote', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return res.status(400).json({ error: 'Coordenadas inválidas para cotizar envío Express.' });
    }
    const state = loadState();
    const pricing = state.deliveryPricing || DEFAULT_DELIVERY_PRICING;
    const zones: DeliveryZone[] = Array.isArray(state.deliveryZones) ? state.deliveryZones : DEFAULT_DELIVERY_ZONES;
    const origin = state.restaurantCoords || RESTAURANT_COORDS;
    const dest = { lat, lng };

    // 1. Check if destination falls inside any configured Delivery Zone (Circle or Polygon)
    let matchedZone: DeliveryZone | null = null;
    let minZoneDist = Infinity;
    for (const z of zones) {
      if (z.shapeType === 'polygon' && Array.isArray(z.polygonPoints) && z.polygonPoints.length >= 3) {
        if (isPointInPolygon(dest, z.polygonPoints)) {
          matchedZone = z;
          break;
        }
      } else {
        const d = calculateDistanceKm(z.center, dest);
        if (d <= z.radiusKm && d < minZoneDist) {
          minZoneDist = d;
          matchedZone = z;
        }
      }
    }

    const route = await computeRealRoadDistance(origin, dest, pricing);
    const withinCoverage = isWithinDeliveryCoverage(route.distanceKm, 'express', pricing);

    let deliveryFee: number;
    let matchedZoneName: string | undefined;
    let isFallbackAlgorithm = false;

    if (matchedZone) {
      deliveryFee = matchedZone.fee;
      matchedZoneName = matchedZone.name;
    } else {
      // Hybrid Fallback: if outside explicit zones, use automatic road algorithm (nearest neighbor proximity reference)
      isFallbackAlgorithm = true;
      deliveryFee = calculateDeliveryFee(route.distanceKm, 'express', pricing);
    }

    const quote: DeliveryQuote = {
      distanceKm: route.distanceKm,
      straightLineKm: route.straightLineKm,
      durationMinutes: route.durationMinutes,
      deliveryFee,
      matchedZoneName,
      isFallbackAlgorithm,
      withinCoverage,
      maxCoverageKm: pricing.maxCoverageKm,
      source: matchedZone ? 'zone_match' : route.source,
    };
    return res.json({ quote, pricing, zones });
  });

  app.put('/api/delivery/zones', (req, res) => {
    const state = loadState();
    const zones = Array.isArray(req.body?.zones) ? req.body.zones : DEFAULT_DELIVERY_ZONES;
    state.deliveryZones = zones;
    saveState(state);
    broadcast('delivery:zones', zones);
    return res.json({ deliveryZones: zones });
  });

  app.put('/api/delivery/pricing', (req, res) => {
    const state = loadState();
    const current = state.deliveryPricing || DEFAULT_DELIVERY_PRICING;
    const b = req.body || {};

    const baseFee = Math.max(0, Math.round(Number(b.baseFee ?? current.baseFee)));
    const baseDistanceKm = Math.max(0.5, Number(b.baseDistanceKm ?? current.baseDistanceKm));
    const referenceMaxFee = Math.max(baseFee, Math.round(Number(b.referenceMaxFee ?? current.referenceMaxFee)));
    const referenceMaxDistanceKm = Math.max(
      baseDistanceKm + 0.5,
      Number(b.referenceMaxDistanceKm ?? current.referenceMaxDistanceKm)
    );
    const maxCoverageKm = Math.max(
      baseDistanceKm,
      Number(b.maxCoverageKm ?? current.maxCoverageKm)
    );
    const roundingStep = [10, 25, 50, 100].includes(Number(b.roundingStep))
      ? Number(b.roundingStep)
      : current.roundingStep;

    const updated: DeliveryPricingConfig = {
      baseFee,
      baseDistanceKm: Number(baseDistanceKm.toFixed(2)),
      referenceMaxFee,
      referenceMaxDistanceKm: Number(referenceMaxDistanceKm.toFixed(2)),
      maxCoverageKm: Number(maxCoverageKm.toFixed(2)),
      roundingStep,
      roadFallbackFactor: current.roadFallbackFactor || 1.24,
    };

    state.deliveryPricing = updated;
    saveState(state);
    broadcast('delivery:pricing', updated);
    return res.json({ deliveryPricing: updated });
  });

  app.put('/api/schedule', (req, res) => {
    const state = loadState();
    const current = state.restaurantSchedule || DEFAULT_RESTAURANT_SCHEDULE;
    const b = req.body || {};

    const rawWeekly = (b.weekly && typeof b.weekly === 'object' ? b.weekly : current.weekly) as Record<string, Partial<DaySchedule>>;
    const weekly: Record<string, DaySchedule> = {};
    for (const dayKey of ['1', '2', '3', '4', '5', '6', '0']) {
      const prevDay = current.weekly[dayKey] || DEFAULT_RESTAURANT_SCHEDULE.weekly[dayKey];
      const nextDay = rawWeekly[dayKey] || {};
      const openTime = typeof nextDay.openTime === 'string' && nextDay.openTime ? nextDay.openTime : prevDay.openTime;
      const closeTime = typeof nextDay.closeTime === 'string' && nextDay.closeTime ? nextDay.closeTime : prevDay.closeTime;
      const pickupOpenTime =
        typeof nextDay.pickupOpenTime === 'string' && nextDay.pickupOpenTime
          ? nextDay.pickupOpenTime
          : prevDay.pickupOpenTime || openTime;
      const pickupCloseTime =
        typeof nextDay.pickupCloseTime === 'string' && nextDay.pickupCloseTime
          ? nextDay.pickupCloseTime
          : prevDay.pickupCloseTime || closeTime;

      weekly[dayKey] = {
        enabled: typeof nextDay.enabled === 'boolean' ? nextDay.enabled : prevDay.enabled,
        openTime,
        closeTime,
        expressEnabled:
          typeof nextDay.expressEnabled === 'boolean' ? nextDay.expressEnabled : prevDay.expressEnabled,
        pickupEnabled:
          typeof nextDay.pickupEnabled === 'boolean' ? nextDay.pickupEnabled : prevDay.pickupEnabled,
        pickupOpenTime,
        pickupCloseTime,
      };
    }

    const holidays = Array.isArray(b.holidays) ? b.holidays : current.holidays;
    const specialMessageClosed =
      typeof b.specialMessageClosed === 'string'
        ? b.specialMessageClosed.trim()
        : current.specialMessageClosed;

    const updated: RestaurantSchedule = {
      weekly,
      holidays,
      specialMessageClosed,
    };

    state.restaurantSchedule = updated;
    saveState(state);
    broadcast('restaurant:schedule', updated);
    return res.json({ restaurantSchedule: updated });
  });

  // Create order from Cliente Storefront
  app.post('/api/orders', async (req, res) => {
    const state = loadState();
    const body = req.body;

    if (!body || !Array.isArray(body.items) || body.items.length === 0) {
      return res.status(400).json({ error: 'El pedido debe incluir al menos un producto.' });
    }
    if (!body.customer?.name || !body.customer?.phone) {
      return res.status(400).json({ error: 'Nombre y teléfono del cliente son obligatorios.' });
    }

    const mode = body.mode === 'pickup' ? 'pickup' : 'express';

    // Verify operating schedule & holiday closures per mode (Express vs Retiro)
    const schedule = state.restaurantSchedule || DEFAULT_RESTAURANT_SCHEDULE;
    const scheduleCheck = evaluateScheduleForMode(schedule, mode);
    if (!scheduleCheck.isOpen) {
      return res.status(400).json({
        error:
          scheduleCheck.reason ||
          schedule.specialMessageClosed ||
          'El restaurante se encuentra cerrado en este momento.',
      });
    }
    const restaurantCoords = state.restaurantCoords || RESTAURANT_COORDS;
    const customerCoords = body.customer?.coords ?? restaurantCoords;
    const pricing = state.deliveryPricing || DEFAULT_DELIVERY_PRICING;

    // Revalidate menu items and compute authoritative subtotal
    const lineItems: OrderLineItem[] = [];
    for (const reqItem of body.items) {
      const menuItem = state.menu.find((m) => m.id === reqItem.menuItemId);
      if (!menuItem || !menuItem.active) {
        return res.status(400).json({ error: `Producto no disponible: ${reqItem.menuItemId}` });
      }
      if (!menuItem.available) {
        return res.status(409).json({
          error: `El producto "${menuItem.name}" fue marcado como agotado por cocina.`,
        });
      }
      const qty = Math.max(1, Math.min(50, Number(reqItem.quantity) || 1));
      const validMods = (reqItem.selectedModifierIds || [])
        .map((modId: string) => menuItem.modifiers.find((m) => m.id === modId))
        .filter(Boolean);
      const modsSum = validMods.reduce((acc: number, m: { price: number }) => acc + m.price, 0);
      const unitPrice = menuItem.price + modsSum;

      lineItems.push({
        menuItemId: menuItem.id,
        posSku: menuItem.posSku,
        name: menuItem.name,
        category: menuItem.category,
        station: menuItem.station || 'ALL',
        unitPrice,
        quantity: qty,
        selectedModifiers: validMods,
        notes: reqItem.notes ? String(reqItem.notes).slice(0, 160) : undefined,
        lineTotal: unitPrice * qty,
      });
    }

    const subtotal = lineItems.reduce((acc, i) => acc + i.lineTotal, 0);

    // Evaluate promotions server-side (fixed amount, percentage, or free menu item)
    const enteredPromoCode =
      typeof body.promoCode === 'string' ? body.promoCode.trim().toUpperCase() : '';
    const promoEval = evaluatePromotionForCart({
      promotions: state.promotions || [],
      menu: state.menu,
      subtotal,
      enteredCode: enteredPromoCode,
    });

    if (enteredPromoCode) {
      if (promoEval.codeStatus === 'invalid') {
        return res.status(400).json({
          error: `El código promocional "${enteredPromoCode}" no es válido o ya no está activo.`,
        });
      }
      if (promoEval.codeStatus === 'below_minimum' && promoEval.codeTargetPromo) {
        return res.status(400).json({
          error: `El código "${enteredPromoCode}" requiere una compra mínima de ₡${Math.round(
            promoEval.codeTargetPromo.minPurchaseAmount || 0
          ).toLocaleString('es-CR')}.`,
        });
      }
      if (promoEval.codeStatus === 'unavailable') {
        return res.status(400).json({
          error: `El producto de regalo de la promoción "${enteredPromoCode}" no está disponible en este momento.`,
        });
      }
    }

    if (promoEval.appliedPromo && promoEval.benefitType === 'free_item' && promoEval.freeItem) {
      const gift = promoEval.freeItem;
      lineItems.push({
        menuItemId: gift.id,
        posSku: gift.posSku,
        name: `${gift.name} (PROMO GRATIS)`,
        category: gift.category,
        station: gift.station || 'ALL',
        unitPrice: 0,
        quantity: 1,
        selectedModifiers: [],
        notes: `Regalo automático: ${promoEval.appliedPromo.title}`,
        lineTotal: 0,
        isPromoGift: true,
        promoTitle: promoEval.appliedPromo.title,
      });
    }

    const promoDiscount = promoEval.promoDiscount || 0;

    let distanceKm = 0;
    let deliveryFee = 0;
    let isWithinCov = true;

    if (mode === 'express') {
      const roadRoute = await computeRealRoadDistance(restaurantCoords, customerCoords, pricing);
      distanceKm = roadRoute.distanceKm;
      isWithinCov = isWithinDeliveryCoverage(distanceKm, 'express', pricing);
      if (!isWithinCov) {
        return res.status(400).json({
          error: `Tu ubicación está a ${distanceKm} km por carretera y supera la barrera máxima de entrega Express (${pricing.maxCoverageKm} km). Puedes cambiar a Retiro en el local.`,
        });
      }

      // Check delivery zones match first
      const zones: DeliveryZone[] = Array.isArray(state.deliveryZones) ? state.deliveryZones : DEFAULT_DELIVERY_ZONES;
      let matchedZone: DeliveryZone | null = null;
      let minZoneDist = Infinity;
      for (const z of zones) {
        const d = calculateDistanceKm(z.center, customerCoords);
        if (d <= z.radiusKm && d < minZoneDist) {
          minZoneDist = d;
          matchedZone = z;
        }
      }

      if (matchedZone) {
        deliveryFee = matchedZone.fee;
      } else {
        // Hybrid Fallback to algorithm
        deliveryFee = calculateDeliveryFee(distanceKm, 'express', pricing);
      }
    }

    // Loyalty points redemption (10 pts = ₡100 discount, max 50% of post-promo subtotal)
    const postPromoSubtotal = Math.max(0, subtotal - promoDiscount);
    const requestedPoints = Math.max(0, Number(body.redeemPoints) || 0);
    const usablePoints = Math.min(requestedPoints, state.customerProfile.points);
    const maxDiscount = Math.floor(postPromoSubtotal * 0.5);
    const rawDiscount = Math.floor(usablePoints / 10) * 100;
    const loyaltyDiscount = Math.min(rawDiscount, maxDiscount);
    const pointsRedeemed = Math.floor(loyaltyDiscount / 100) * 10;

    const total = Math.max(0, subtotal + deliveryFee - promoDiscount - loyaltyDiscount);
    const pointsEarned = Math.floor(total / 500);

    const paymentMethod = mode === 'pickup' ? 'pago_en_local' : body.payment?.method;
    let cashGiven: number | undefined;
    let changeDue: number | undefined;
    if (mode === 'express' && paymentMethod === 'efectivo') {
      cashGiven = Number(body.payment?.cashGiven) || total;
      if (cashGiven < total) {
        return res.status(400).json({
          error: 'El monto en efectivo con el que paga debe ser mayor o igual al total del pedido.',
        });
      }
      changeDue = cashGiven - total;
    }

    const driverEarnings = mode === 'express' ? Math.max(pricing.baseFee, deliveryFee) : 0;

    const orderNumber = getNextOrderNumber(state.orders);
    const kitchenCode = `${mode === 'express' ? 'EXP' : 'RET'}-${orderNumber}`;

    const newOrder: Order = {
      id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      orderNumber,
      kitchenCode,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: 'PENDIENTE',
      mode,
      customer: {
        name: String(body.customer.name).trim(),
        phone: String(body.customer.phone).trim(),
        email: mode === 'pickup' ? '' : String(body.customer.email || '').trim(),
        address:
          mode === 'pickup'
            ? `Retiro en local — ${state.restaurantAddress}`
            : String(body.customer.address || 'Ubicación seleccionada en mapa').trim(),
        reference: mode === 'pickup' ? '' : String(body.customer.reference || '').trim(),
        coords: customerCoords,
      },
      items: lineItems,
      subtotal,
      deliveryFee,
      distanceKm,
      loyaltyDiscount,
      pointsRedeemed,
      pointsEarned,
      ...(promoDiscount > 0 ? { promoDiscount } : {}),
      ...(promoEval.appliedPromo
        ? {
            appliedPromoId: promoEval.appliedPromo.id,
            appliedPromoTitle: promoEval.appliedPromo.title,
            appliedPromoCode: promoEval.appliedPromo.promoCode,
            appliedPromoBenefitType: promoEval.benefitType || undefined,
          }
        : {}),
      total,
      payment: {
        method: paymentMethod,
        cashGiven,
        changeDue,
        sinpeReference:
          mode === 'express' && body.payment?.sinpeReference
            ? String(body.payment.sinpeReference).trim()
            : undefined,
        cardLast4:
          mode === 'express' && body.payment?.cardLast4
            ? String(body.payment.cardLast4).slice(-4)
            : undefined,
        paidOnline:
          mode === 'express' &&
          (paymentMethod === 'tarjeta_online' ||
            (paymentMethod === 'sinpe' && Boolean(body.payment?.sinpeReference))),
      },
      driverEarnings,
      printStatus: 'NO_IMPRESO',
      posSynced: false,
      supportMessages: [],
    };

    state.customerProfile = {
      ...state.customerProfile,
      name: newOrder.customer.name,
      phone: newOrder.customer.phone,
      email: newOrder.customer.email || state.customerProfile.email,
      address: mode === 'express' ? newOrder.customer.address : state.customerProfile.address,
      reference: newOrder.customer.reference || state.customerProfile.reference,
      coords: mode === 'express' ? customerCoords : state.customerProfile.coords,
      preferredMode: mode,
      preferredPayment: mode === 'express' ? paymentMethod : state.customerProfile.preferredPayment,
      points: Math.max(0, state.customerProfile.points - pointsRedeemed),
    };

    state.orders.unshift(newOrder);
    saveState(state);

    broadcast('order:created', newOrder);
    broadcast('customer:profile', state.customerProfile);

    return res.status(201).json({ order: newOrder, customerProfile: state.customerProfile });
  });

  // Update order status (Cocina Accept/Reject/Ready, Motorizado Take/Deliver)
  app.patch('/api/orders/:id/status', async (req, res) => {
    const state = loadState();
    const order = state.orders.find((o) => o.id === req.params.id);
    if (!order) {
      return res.status(404).json({ error: 'Pedido no encontrado.' });
    }

    const { status, prepMinutes, rejectReason, driverId } = req.body as {
      status: OrderStatus;
      prepMinutes?: number;
      rejectReason?: string;
      driverId?: string;
    };

    order.status = status;
    order.updatedAt = new Date().toISOString();

    if (status === 'PREPARANDO') {
      order.prepMinutes = prepMinutes || 20;
      order.acceptedAt = new Date().toISOString();

      state.customerProfile.points += order.pointsEarned;

      if (state.printerConfig.autoPrintOnAccept) {
        const printJob = await dispatchThermalPrint(order, state.printerConfig, state.restaurantName);
        state.printLogs.unshift(printJob);
        order.printStatus = printJob.status === 'ENVIADO_TCP' ? 'IMPRESO_RED' : 'COLA_REST';
        broadcast('printer:job', printJob);
      }

      if (state.posConfig.autoSyncOnAccept) {
        order.posSynced = true;
        const posLog = {
          id: `pos_${Date.now()}`,
          event: 'ORDER_ACCEPTED_PUSH',
          endpoint: state.posConfig.webhookUrl,
          status: 'SINCRONIZADO' as const,
          payloadSummary: `Pedido ${getOrderCode(order)} · ${order.customer.name} (${order.items.length} ítems · ${order.total} CRC) enviado a ${state.posConfig.posName}`,
          createdAt: new Date().toISOString(),
        };
        state.posSyncLogs.unshift(posLog);
        broadcast('pos:log', posLog);
      }
    }

    if (status === 'RECHAZADO') {
      order.rejectReason = rejectReason || 'Cocina saturada temporalmente';
      if (order.pointsRedeemed > 0) {
        state.customerProfile.points += order.pointsRedeemed;
      }
    }

    if ((status === 'PREPARANDO' || status === 'LISTO_DESPACHO') && driverId) {
      const driver = state.drivers.find((d) => d.id === driverId);
      if (driver) {
        order.driverId = driver.id;
        order.driverUid = driver.uid;
        order.driverName = driver.name;
        order.driverPhone = driver.phone;
        order.driverEmail = driver.email;
        order.driverVehicle = driver.vehicle;
        order.driverPlate = driver.plate;
        order.driverRatingAvg = driver.ratingAvg;
        order.driverCoords = driver.coords ? { ...driver.coords } : { ...state.restaurantCoords };
      }
    }

    if (status === 'EN_CAMINO' && driverId) {
      const driver = state.drivers.find((d) => d.id === driverId);
      if (driver) {
        order.driverId = driver.id;
        order.driverUid = driver.uid;
        order.driverName = driver.name;
        order.driverPhone = driver.phone;
        order.driverEmail = driver.email;
        order.driverVehicle = driver.vehicle;
        order.driverPlate = driver.plate;
        order.driverRatingAvg = driver.ratingAvg;
        order.driverCoords = driver.coords ? { ...driver.coords } : { ...state.restaurantCoords };
      }
    }

    if (status === 'ENTREGADO') {
      order.deliveredAt = order.updatedAt;
      if (order.mode === 'express') {
        order.driverCoords = { ...order.customer.coords };
      }
    }

    saveState(state);
    broadcast('order:updated', order);
    if (status === 'LISTO_DESPACHO' && order.mode === 'express') {
      broadcast('driver:dispatched', { order, targetDriverId: order.driverId || null });
    }
    broadcast('customer:profile', state.customerProfile);

    return res.json({ order, customerProfile: state.customerProfile });
  });

  // Dispatch or assign an Express order directly to a connected driver or to all connected drivers
  app.post('/api/orders/:id/dispatch', (req, res) => {
    const state = loadState();
    const order = state.orders.find((o) => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado.' });
    if (order.mode !== 'express') {
      return res.status(400).json({ error: 'Solo los pedidos Express se envían a motorizados.' });
    }

    const { driverId, markReady } = req.body as {
      driverId?: string | null;
      markReady?: boolean;
    };

    if (driverId) {
      const driver = state.drivers.find((d) => d.id === driverId);
      if (!driver) return res.status(404).json({ error: 'Motorizado no encontrado.' });
      order.driverId = driver.id;
      order.driverUid = driver.uid;
      order.driverName = driver.name;
      order.driverPhone = driver.phone;
      order.driverEmail = driver.email;
      order.driverVehicle = driver.vehicle;
      order.driverPlate = driver.plate;
      order.driverRatingAvg = driver.ratingAvg;
      order.driverCoords = driver.coords ? { ...driver.coords } : { ...state.restaurantCoords };
    } else {
      order.driverId = undefined;
      order.driverUid = undefined;
      order.driverName = undefined;
      order.driverPhone = undefined;
      order.driverEmail = undefined;
      order.driverVehicle = undefined;
      order.driverPlate = undefined;
      order.driverRatingAvg = undefined;
    }

    if (markReady && (order.status === 'PENDIENTE' || order.status === 'PREPARANDO')) {
      order.status = 'LISTO_DESPACHO';
    }
    order.updatedAt = new Date().toISOString();

    saveState(state);
    broadcast('order:updated', order);
    broadcast('driver:dispatched', {
      order,
      targetDriverId: order.driverId || null,
    });

    return res.json({ order });
  });

  // Update driver GPS location for active order
  app.patch('/api/orders/:id/location', (req, res) => {
    const state = loadState();
    const order = state.orders.find((o) => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado.' });

    const { lat, lng } = req.body;
    if (typeof lat !== 'number' || typeof lng !== 'number') {
      return res.status(400).json({ error: 'Coordenadas inválidas.' });
    }

    order.driverCoords = { lat, lng };
    order.updatedAt = new Date().toISOString();

    const driver = state.drivers.find((d) => d.id === order.driverId);
    if (driver) {
      driver.coords = { lat, lng };
    }

    saveState(state);
    broadcast('order:location', {
      orderId: order.id,
      driverId: order.driverId,
      coords: order.driverCoords,
    });

    return res.json({ ok: true, coords: order.driverCoords });
  });

  // Customer order rating
  app.post('/api/orders/:id/rating', (req, res) => {
    const state = loadState();
    const order = state.orders.find((o) => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado.' });

    const { foodStars, driverStars, comment } = req.body;
    order.rating = {
      foodStars: Math.min(5, Math.max(1, Number(foodStars) || 5)),
      driverStars: Math.min(5, Math.max(1, Number(driverStars) || 5)),
      comment: String(comment || '').trim(),
      createdAt: new Date().toISOString(),
    };
    order.updatedAt = new Date().toISOString();

    saveState(state);
    broadcast('order:updated', order);
    return res.json({ order });
  });

  // Real-time support chat message per order
  app.post('/api/orders/:id/support', (req, res) => {
    const state = loadState();
    const order = state.orders.find((o) => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado.' });

    const { sender, authorName, text } = req.body;
    if (!text || !String(text).trim()) {
      return res.status(400).json({ error: 'El mensaje no puede estar vacío.' });
    }

    const message: SupportMessage = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      sender: sender === 'soporte' ? 'soporte' : 'cliente',
      authorName: String(authorName || (sender === 'soporte' ? 'Soporte POS' : order.customer.name)),
      text: String(text).trim(),
      timestamp: new Date().toISOString(),
    };

    order.supportMessages.push(message);
    order.updatedAt = new Date().toISOString();
    saveState(state);

    broadcast('order:support', { orderId: order.id, message });
    return res.json({ message, order });
  });

  // Direct real-time chat between Customer and Assigned Driver on an Express order
  app.post('/api/orders/:id/driver-chat', (req, res) => {
    const state = loadState();
    const order = state.orders.find((o) => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado.' });

    const { sender, authorName, text } = req.body as {
      sender?: 'cliente' | 'motorizado';
      authorName?: string;
      text?: string;
    };
    const cleanText = String(text || '').trim().slice(0, 600);
    if (!cleanText) {
      return res.status(400).json({ error: 'El mensaje no puede estar vacío.' });
    }

    const resolvedSender = sender === 'motorizado' ? 'motorizado' : 'cliente';
    const message: SupportMessage = {
      id: `dmsg_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      sender: resolvedSender,
      authorName: String(
        authorName ||
          (resolvedSender === 'motorizado'
            ? order.driverName || 'Motorizado'
            : order.customer.name)
      )
        .trim()
        .slice(0, 80),
      text: cleanText,
      timestamp: new Date().toISOString(),
    };

    if (!Array.isArray(order.driverMessages)) {
      order.driverMessages = [];
    }
    order.driverMessages.push(message);
    order.updatedAt = new Date().toISOString();
    saveState(state);

    broadcast('order:driver_message', { orderId: order.id, message });
    return res.json({ message, order });
  });

  // Cocina toggle product availability (Agotado / Disponible)
  app.patch('/api/menu/:id/availability', (req, res) => {
    const state = loadState();
    const item = state.menu.find((m) => m.id === req.params.id);
    if (!item) return res.status(404).json({ error: 'Producto no encontrado.' });

    item.available = Boolean(req.body.available);
    saveState(state);

    broadcast('menu:updated', state.menu);
    return res.json({ item, menu: state.menu });
  });

  // POS REST API: Sync or add menu item from external POS
  app.post('/api/pos/sync-menu', (req, res) => {
    const state = loadState();
    const { posSku, name, description, categoryId, category, price, available, prepMinutes } = req.body;
    if (!name || typeof price !== 'number') {
      return res.status(400).json({ error: 'Nombre y precio numérico son obligatorios desde el POS.' });
    }

    const cat =
      state.categories.find((c) => c.id === categoryId) ||
      state.categories.find((c) => c.name.toLowerCase() === String(category || '').toLowerCase()) ||
      state.categories[0];

    const taxRate = 0.13;
    const netPrice = Number((price / (1 + taxRate)).toFixed(2));
    const taxAmount = Number((price - netPrice).toFixed(2));

    const existing = state.menu.find((m) => m.posSku === posSku && posSku);
    if (existing) {
      existing.name = String(name).trim();
      existing.description = String(description || existing.description);
      if (cat) {
        existing.categoryId = cat.id;
        existing.category = cat.name;
      }
      existing.price = price;
      existing.netPrice = netPrice;
      existing.taxAmount = taxAmount;
      existing.available = available !== undefined ? Boolean(available) : existing.available;
      existing.prepMinutes = prepMinutes || existing.prepMinutes;
    } else {
      const newItem: MenuItem = {
        id: `prod-${Date.now()}`,
        posSku: posSku || `POL-${Math.floor(100 + Math.random() * 900)}`,
        name: String(name).trim(),
        description: String(description || '').trim(),
        categoryId: cat?.id || 'cat-1787257504257',
        category: cat?.name || 'POLLO FRITO',
        price,
        netPrice,
        taxRate,
        taxAmount,
        station: 'ALL',
        inventory: 100,
        active: true,
        available: available !== undefined ? Boolean(available) : true,
        prepMinutes: Number(prepMinutes) || 12,
        modifiers: [],
      };
      state.menu.push(newItem);
    }

    const log = {
      id: `pos_${Date.now()}`,
      event: 'POS_MENU_UPSERT',
      endpoint: '/api/pos/sync-menu',
      status: 'SINCRONIZADO' as const,
      payloadSummary: `SKU ${posSku || 'nuevo'} · ${name} (₡${price})`,
      createdAt: new Date().toISOString(),
    };
    state.posSyncLogs.unshift(log);
    saveState(state);

    broadcast('menu:updated', state.menu);
    broadcast('pos:log', log);
    return res.json({ menu: state.menu, log });
  });

  // POS REST API: Get orders for POS polling
  app.get('/api/pos/orders', (_req, res) => {
    const state = loadState();
    res.json({
      posName: state.posConfig.posName,
      totalOrders: state.orders.length,
      orders: state.orders,
    });
  });

  // POS Config update
  app.patch('/api/pos/config', (req, res) => {
    const state = loadState();
    state.posConfig = { ...state.posConfig, ...req.body };
    saveState(state);
    broadcast('pos:config', state.posConfig);
    res.json(state.posConfig);
  });

  // Thermal Printer Config & REST Print Queue
  app.patch('/api/printer/config', (req, res) => {
    const state = loadState();
    state.printerConfig = { ...state.printerConfig, ...req.body };
    saveState(state);
    broadcast('printer:config', state.printerConfig);
    res.json(state.printerConfig);
  });

  app.get('/api/printer/queue', (_req, res) => {
    const state = loadState();
    res.json({
      printer: state.printerConfig,
      jobs: state.printLogs.slice(0, 25),
    });
  });

  app.post('/api/printer/print/:orderId', async (req, res) => {
    const state = loadState();
    const order = state.orders.find((o) => o.id === req.params.orderId);
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado.' });

    const job = await dispatchThermalPrint(order, state.printerConfig, state.restaurantName);
    state.printLogs.unshift(job);
    order.printStatus = job.status === 'ENVIADO_TCP' ? 'IMPRESO_RED' : 'COLA_REST';
    saveState(state);

    broadcast('printer:job', job);
    broadcast('order:updated', order);
    return res.json({ job, order });
  });

  app.post('/api/printer/test', async (_req, res) => {
    const state = loadState();
    const sampleOrder: Order =
      state.orders[0] ||
      ({
        id: 'test_print',
        orderNumber: 9999,
        kitchenCode: 'EXP-9999',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        status: 'PREPARANDO',
        mode: 'express',
        customer: {
          name: 'Prueba Impresora Red',
          phone: '8800-0000',
          email: '',
          address: 'Prueba conexión térmica Wi-Fi / REST',
          reference: 'Test automático',
          coords: RESTAURANT_COORDS,
        },
        items: [
          {
            menuItemId: 'test',
            posSku: 'TEST-01',
            name: 'Ticket de Prueba ESC/POS',
            category: 'POLLO FRITO',
            station: 'ALL',
            unitPrice: 1000,
            quantity: 1,
            selectedModifiers: [],
            lineTotal: 1000,
          },
        ],
        subtotal: 1000,
        deliveryFee: 0,
        distanceKm: 0,
        loyaltyDiscount: 0,
        pointsRedeemed: 0,
        pointsEarned: 0,
        total: 1000,
        payment: { method: 'efectivo', cashGiven: 2000, changeDue: 1000, paidOnline: false },
        prepMinutes: 15,
        driverEarnings: 0,
        printStatus: 'NO_IMPRESO',
        posSynced: true,
        supportMessages: [],
      } satisfies Order);

    const job = await dispatchThermalPrint(sampleOrder, state.printerConfig, state.restaurantName);
    state.printLogs.unshift(job);
    saveState(state);
    broadcast('printer:job', job);
    return res.json({ job });
  });

  // List all driver profiles
  app.get('/api/drivers', (_req, res) => {
    const state = loadState();
    return res.json({ drivers: state.drivers });
  });

  // Create a new driver profile (name, email, phone, vehicle, plate)
  app.post('/api/drivers', (req, res) => {
    const state = loadState();
    const { name, email, phone, vehicle, plate, online, notes, uid } = req.body as {
      name?: string;
      email?: string;
      phone?: string;
      vehicle?: string;
      plate?: string;
      online?: boolean;
      notes?: string;
      uid?: string;
    };

    const cleanName = String(name || '').trim().slice(0, 80);
    const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 120);
    const cleanPhone = String(phone || '').trim().slice(0, 30);
    const cleanVehicle = String(vehicle || 'Moto Express').trim().slice(0, 80);
    const cleanPlate = String(plate || '').trim().toUpperCase().slice(0, 24);
    const cleanNotes = notes ? String(notes).trim().slice(0, 200) : undefined;

    if (!cleanName || !cleanEmail || !cleanPhone) {
      return res.status(400).json({
        error: 'Nombre, correo electrónico y número de teléfono son obligatorios.',
      });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'El correo electrónico del motorizado no es válido.' });
    }
    if (state.drivers.some((d) => d.email.toLowerCase() === cleanEmail)) {
      return res.status(409).json({
        error: 'Ya existe un motorizado registrado con ese correo electrónico.',
      });
    }

    const newDriver: Driver = {
      id: `drv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      vehicle: cleanVehicle || 'Moto Express',
      plate: cleanPlate || 'PENDIENTE',
      online: online !== undefined ? Boolean(online) : true,
      coords: { ...state.restaurantCoords },
      ratingAvg: 5.0,
      uid: uid ? String(uid).trim().slice(0, 128) : undefined,
      notes: cleanNotes,
      updatedAt: new Date().toISOString(),
    };

    state.drivers.push(newDriver);
    saveState(state);
    broadcast('drivers:updated', state.drivers);
    return res.status(201).json({ driver: newDriver, drivers: state.drivers });
  });

  // Update an existing driver profile (propagates updated info to active assigned orders)
  app.patch('/api/drivers/:id', (req, res) => {
    const state = loadState();
    const driver = state.drivers.find((d) => d.id === req.params.id);
    if (!driver) return res.status(404).json({ error: 'Motorizado no encontrado.' });

    const { name, email, phone, vehicle, plate, online, notes, uid } = req.body as Partial<Driver>;

    if (name !== undefined) {
      const cleanName = String(name).trim().slice(0, 80);
      if (!cleanName) return res.status(400).json({ error: 'El nombre no puede quedar vacío.' });
      driver.name = cleanName;
    }
    if (email !== undefined) {
      const cleanEmail = String(email).trim().toLowerCase().slice(0, 120);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({ error: 'El correo electrónico no es válido.' });
      }
      const dup = state.drivers.find((d) => d.id !== driver.id && d.email.toLowerCase() === cleanEmail);
      if (dup) {
        return res.status(409).json({ error: 'Ese correo ya pertenece a otro motorizado.' });
      }
      driver.email = cleanEmail;
    }
    if (phone !== undefined) {
      const cleanPhone = String(phone).trim().slice(0, 30);
      if (!cleanPhone) return res.status(400).json({ error: 'El número de teléfono es obligatorio.' });
      driver.phone = cleanPhone;
    }
    if (vehicle !== undefined) {
      driver.vehicle = String(vehicle).trim().slice(0, 80) || driver.vehicle;
    }
    if (plate !== undefined) {
      driver.plate = String(plate).trim().toUpperCase().slice(0, 24) || driver.plate;
    }
    if (online !== undefined) {
      driver.online = Boolean(online);
    }
    if (notes !== undefined) {
      driver.notes = String(notes).trim().slice(0, 200);
    }
    if (uid !== undefined) {
      driver.uid = uid ? String(uid).trim().slice(0, 128) : undefined;
    }
    driver.updatedAt = new Date().toISOString();

    // Propagate updated contact info to active orders assigned to this driver
    const updatedOrders: Order[] = [];
    state.orders.forEach((o) => {
      if (o.driverId === driver.id && o.status !== 'ENTREGADO' && o.status !== 'RECHAZADO') {
        o.driverName = driver.name;
        o.driverPhone = driver.phone;
        o.driverEmail = driver.email;
        o.driverVehicle = driver.vehicle;
        o.driverPlate = driver.plate;
        o.driverUid = driver.uid;
        o.updatedAt = driver.updatedAt || new Date().toISOString();
        updatedOrders.push(o);
      }
    });

    saveState(state);
    broadcast('drivers:updated', state.drivers);
    updatedOrders.forEach((o) => broadcast('order:updated', o));
    return res.json({ driver, drivers: state.drivers });
  });

  // Delete a driver profile (blocked if driver currently has an EN_CAMINO delivery)
  app.delete('/api/drivers/:id', (req, res) => {
    const state = loadState();
    const idx = state.drivers.findIndex((d) => d.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Motorizado no encontrado.' });

    const activeDelivery = state.orders.find(
      (o) => o.driverId === req.params.id && o.status === 'EN_CAMINO'
    );
    if (activeDelivery) {
      return res.status(409).json({
        error: `No se puede eliminar mientras tenga el pedido ${getOrderCode(activeDelivery)} en camino.`,
      });
    }

    state.drivers.splice(idx, 1);
    saveState(state);
    broadcast('drivers:updated', state.drivers);
    return res.json({ ok: true, drivers: state.drivers });
  });

  // Driver online/offline status
  app.patch('/api/drivers/:id/status', (req, res) => {
    const state = loadState();
    const driver = state.drivers.find((d) => d.id === req.params.id);
    if (!driver) return res.status(404).json({ error: 'Motorizado no encontrado.' });

    driver.online = Boolean(req.body.online);
    driver.updatedAt = new Date().toISOString();
    saveState(state);
    broadcast('drivers:updated', state.drivers);
    return res.json({ driver, drivers: state.drivers });
  });

  // List driver shift closures (optional ?driverId= or ?date=YYYY-MM-DD)
  app.get('/api/drivers/shifts', (req, res) => {
    const state = loadState();
    let shifts = Array.isArray(state.shiftClosures) ? state.shiftClosures : [];
    const driverId = typeof req.query.driverId === 'string' ? req.query.driverId.trim() : '';
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (driverId) {
      shifts = shifts.filter((s) => s.driverId === driverId);
    }
    if (date) {
      shifts = shifts.filter((s) => s.businessDate === date);
    }
    return res.json({ shiftClosures: shifts });
  });

  // Close & settle a driver's current business-day shift so daily counters reset cleanly for the next shift/day
  app.post('/api/drivers/:id/close-shift', (req, res) => {
    const state = loadState();
    const driver = state.drivers.find((d) => d.id === req.params.id);
    if (!driver) return res.status(404).json({ error: 'Motorizado no encontrado.' });

    const activeDelivery = state.orders.find(
      (o) => o.driverId === driver.id && o.status === 'EN_CAMINO'
    );
    if (activeDelivery) {
      return res.status(409).json({
        error: `No puedes cerrar la jornada mientras el pedido ${getOrderCode(activeDelivery)} esté en camino.`,
      });
    }

    const { businessDate, goOffline, notes } = (req.body || {}) as {
      businessDate?: string;
      goOffline?: boolean;
      notes?: string;
    };

    const targetDate =
      businessDate && /^\d{4}-\d{2}-\d{2}$/.test(businessDate)
        ? businessDate
        : getLocalBusinessDateKey();

    if (!Array.isArray(state.shiftClosures)) {
      state.shiftClosures = [];
    }

    const alreadySettledOrderIds = new Set<string>();
    state.shiftClosures
      .filter((s) => s.driverId === driver.id && s.businessDate === targetDate)
      .forEach((s) => s.orderIds.forEach((oid) => alreadySettledOrderIds.add(oid)));

    const unsettledOrders = state.orders.filter(
      (o) =>
        o.mode === 'express' &&
        o.status === 'ENTREGADO' &&
        o.driverId === driver.id &&
        getLocalBusinessDateKey(o.deliveredAt || o.updatedAt || o.createdAt) === targetDate &&
        !alreadySettledOrderIds.has(o.id)
    );

    if (unsettledOrders.length === 0) {
      return res.status(400).json({
        error: 'Este motorizado no tiene entregas pendientes de cierre en la jornada de hoy.',
      });
    }

    const totalEarnings = unsettledOrders.reduce((sum, o) => sum + (Number(o.driverEarnings) || 0), 0);
    const cashToSettle = unsettledOrders
      .filter((o) => o.payment.method === 'efectivo')
      .reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const sinpeTotal = unsettledOrders
      .filter((o) => o.payment.method === 'sinpe')
      .reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const cardTotal = unsettledOrders
      .filter((o) => o.payment.method === 'tarjeta_entrega' || o.payment.method === 'tarjeta_online')
      .reduce((sum, o) => sum + (Number(o.total) || 0), 0);

    const now = new Date().toISOString();
    const closure: DriverShiftClosure = {
      id: `shift_${targetDate.replace(/-/g, '')}_${driver.id}_${Date.now().toString(36)}`,
      driverId: driver.id,
      driverUid: driver.uid,
      driverName: driver.name,
      driverEmail: driver.email,
      driverPhone: driver.phone,
      businessDate: targetDate,
      closedAt: now,
      tripsCount: unsettledOrders.length,
      totalEarnings,
      cashToSettle,
      sinpeTotal,
      cardTotal,
      orderIds: unsettledOrders.map((o) => o.id),
      notes: notes ? String(notes).trim().slice(0, 200) : undefined,
    };

    state.shiftClosures.unshift(closure);

    if (goOffline !== false) {
      driver.online = false;
      driver.updatedAt = now;
    }

    saveState(state);
    broadcast('driver:shift_closed', { closure, shiftClosures: state.shiftClosures });
    broadcast('drivers:updated', state.drivers);

    return res.status(201).json({
      closure,
      shiftClosures: state.shiftClosures,
      driver,
      drivers: state.drivers,
    });
  });

  // Update driver live GPS location (propagates to driver + all active EN_CAMINO orders)
  app.patch('/api/drivers/:id/location', (req, res) => {
    const state = loadState();
    const driver = state.drivers.find((d) => d.id === req.params.id);
    if (!driver) return res.status(404).json({ error: 'Motorizado no encontrado.' });

    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: 'Coordenadas inválidas.' });
    }

    const coords = { lat, lng };
    const now = new Date().toISOString();
    driver.coords = { ...coords };

    const updatedOrderIds: string[] = [];
    state.orders.forEach((o) => {
      if (o.status === 'EN_CAMINO' && o.driverId === driver.id) {
        o.driverCoords = { ...coords };
        o.updatedAt = now;
        updatedOrderIds.push(o.id);
      }
    });

    saveState(state);
    broadcast('driver:location', { driverId: driver.id, coords });
    updatedOrderIds.forEach((oid) => {
      broadcast('order:location', {
        orderId: oid,
        driverId: driver.id,
        coords,
      });
    });

    return res.json({ driver, coords, updatedOrderIds });
  });

  // Send promotional campaign message & optional economic/free-item rule to clients
  app.post('/api/promotions', (req, res) => {
    const state = loadState();
    const {
      title,
      message,
      promoCode,
      benefitType,
      discountAmount,
      discountPercent,
      maxDiscountAmount,
      freeMenuItemId,
      minPurchaseAmount,
      autoApply,
      active,
    } = req.body || {};

    if (!title || !message) {
      return res.status(400).json({ error: 'Título y mensaje son obligatorios.' });
    }

    const validBenefitTypes: PromoBenefitType[] = [
      'announcement',
      'fixed_amount',
      'percent',
      'free_item',
    ];
    const resolvedType: PromoBenefitType = validBenefitTypes.includes(benefitType)
      ? benefitType
      : Number(discountAmount) > 0
      ? 'fixed_amount'
      : Number(discountPercent) > 0
      ? 'percent'
      : freeMenuItemId
      ? 'free_item'
      : 'announcement';

    const cleanCode = promoCode ? String(promoCode).trim().toUpperCase() : undefined;
    const minPurchase = Math.max(0, Math.round(Number(minPurchaseAmount) || 0));

    let freeItemName: string | undefined;
    let resolvedFreeItemId: string | undefined;
    let resolvedDiscountAmount = 0;
    let resolvedDiscountPercent = 0;
    let resolvedMaxDiscount: number | undefined;

    if (resolvedType === 'fixed_amount') {
      resolvedDiscountAmount = Math.max(0, Math.round(Number(discountAmount) || 0));
      if (resolvedDiscountAmount <= 0) {
        return res
          .status(400)
          .json({ error: 'Ingresa un monto de descuento mayor a ₡0.' });
      }
    } else if (resolvedType === 'percent') {
      resolvedDiscountPercent = Math.min(100, Math.max(0, Math.round(Number(discountPercent) || 0)));
      if (resolvedDiscountPercent <= 0) {
        return res
          .status(400)
          .json({ error: 'Ingresa un porcentaje de descuento entre 1% y 100%.' });
      }
      const cap = Math.max(0, Math.round(Number(maxDiscountAmount) || 0));
      resolvedMaxDiscount = cap > 0 ? cap : undefined;
    } else if (resolvedType === 'free_item') {
      const targetItem = state.menu.find((m) => m.id === String(freeMenuItemId || ''));
      if (!targetItem) {
        return res
          .status(400)
          .json({ error: 'Selecciona un producto válido del menú para regalar.' });
      }
      resolvedFreeItemId = targetItem.id;
      freeItemName = targetItem.name;
    }

    const promo: PromotionMessage = {
      id: `promo_${Date.now()}`,
      title: String(title).trim(),
      message: String(message).trim(),
      promoCode: cleanCode || undefined,
      benefitType: resolvedType,
      ...(resolvedDiscountAmount > 0 ? { discountAmount: resolvedDiscountAmount } : {}),
      ...(resolvedDiscountPercent > 0 ? { discountPercent: resolvedDiscountPercent } : {}),
      ...(resolvedMaxDiscount ? { maxDiscountAmount: resolvedMaxDiscount } : {}),
      ...(resolvedFreeItemId ? { freeMenuItemId: resolvedFreeItemId, freeMenuItemName: freeItemName } : {}),
      ...(minPurchase > 0 ? { minPurchaseAmount: minPurchase } : {}),
      autoApply: resolvedType !== 'announcement' ? (autoApply !== undefined ? Boolean(autoApply) : !cleanCode) : false,
      active: active !== undefined ? Boolean(active) : true,
      sentAt: new Date().toISOString(),
    };

    state.promotions.unshift(promo);
    saveState(state);

    broadcast('promotion:created', promo);
    broadcast('promotions:updated', state.promotions);
    return res.status(201).json({ promo, promotions: state.promotions });
  });

  app.patch('/api/promotions/:id', (req, res) => {
    const state = loadState();
    const promo = state.promotions.find((p) => p.id === req.params.id);
    if (!promo) {
      return res.status(404).json({ error: 'Promoción no encontrada.' });
    }
    const { active, autoApply, minPurchaseAmount } = req.body || {};
    if (active !== undefined) {
      promo.active = Boolean(active);
    }
    if (autoApply !== undefined) {
      promo.autoApply = Boolean(autoApply);
    }
    if (minPurchaseAmount !== undefined) {
      const nextMin = Math.max(0, Math.round(Number(minPurchaseAmount) || 0));
      promo.minPurchaseAmount = nextMin > 0 ? nextMin : undefined;
    }
    saveState(state);
    broadcast('promotions:updated', state.promotions);
    return res.json({ promo, promotions: state.promotions });
  });

  app.delete('/api/promotions/:id', (req, res) => {
    const state = loadState();
    const prevLen = state.promotions.length;
    state.promotions = state.promotions.filter((p) => p.id !== req.params.id);
    if (state.promotions.length === prevLen) {
      return res.status(404).json({ error: 'Promoción no encontrada.' });
    }
    saveState(state);
    broadcast('promotions:updated', state.promotions);
    return res.json({ promotions: state.promotions });
  });

  // ============================================================================
  // OVER-THE-AIR (OTA) APP RELEASE & SEPARATE MOBILE PWA INSTALLERS
  // ============================================================================
  const VALID_MODULES: AppModule[] = ['cliente', 'motorizado', 'cocina', 'pos'];

  function bumpPatchVersion(current: string): string {
    const parts = String(current || '1.0.0')
      .replace(/^v/i, '')
      .split('.')
      .map((n) => parseInt(n, 10));
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n) && n >= 0)) {
      return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
    }
    return '1.0.1';
  }

  app.get('/api/app/version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const state = loadState();
    return res.json({ appRelease: state.appRelease });
  });

  app.post('/api/app/publish-update', (req, res) => {
    const state = loadState();
    const body = req.body || {};
    const requestedVersion =
      typeof body.version === 'string' && body.version.trim()
        ? body.version.trim().replace(/^v/i, '')
        : bumpPatchVersion(state.appRelease?.version || '1.0.0');
    const notes =
      typeof body.notes === 'string' && body.notes.trim()
        ? body.notes.trim().slice(0, 280)
        : 'Mejoras de rendimiento, catálogo y estabilidad aplicadas automáticamente.';
    const rawTargets = Array.isArray(body.targetModules) ? body.targetModules : VALID_MODULES;
    const targetModules = rawTargets.filter((m: unknown): m is AppModule =>
      VALID_MODULES.includes(m as AppModule)
    );

    const release: AppReleaseInfo = {
      version: requestedVersion,
      notes,
      publishedAt: new Date().toISOString(),
      targetModules: targetModules.length > 0 ? targetModules : [...VALID_MODULES],
    };

    state.appRelease = release;
    const log = {
      id: `pos_${Date.now()}`,
      event: 'APP_OTA_PUBLISHED',
      endpoint: '/api/app/publish-update',
      status: 'SINCRONIZADO' as const,
      payloadSummary: `Versión v${release.version} enviada a ${release.targetModules.join(', ')}: ${release.notes}`,
      createdAt: release.publishedAt,
    };
    state.posSyncLogs.unshift(log);
    saveState(state);

    broadcast('app:update', release);
    broadcast('pos:log', log);
    return res.json({ appRelease: release });
  });

  // Ensure Service Workers always allow root scope and are never aggressively cached
  app.use((req, res, next) => {
    if (req.path === '/sw.js' || req.path === '/dev-sw.js') {
      res.setHeader('Service-Worker-Allowed', '/');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
    next();
  });

  // Explicit MIME type & credentials-safe headers for standalone per-app Web App Manifests
  app.get(/^\/manifest-(cliente|motorizado|cocina|pos)\.webmanifest$/, (req, res) => {
    const fileName = path.basename(req.path);
    const prodFile = path.resolve(process.cwd(), 'dist', fileName);
    const pubFile = path.resolve(process.cwd(), 'public', fileName);
    const filePath = process.env.NODE_ENV === 'production' && fs.existsSync(prodFile) ? prodFile : pubFile;
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Manifest no encontrado.' });
    }
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(filePath);
  });

  function resolveStandaloneModuleFromPath(reqPath: string): AppModule | null {
    const clean = reqPath.replace(/\/+$/, '') || '/';
    if (clean === '/appcliente' || clean.startsWith('/app/cliente')) return 'cliente';
    if (
      clean === '/appmotorizado' ||
      clean === '/motorizado' ||
      clean.startsWith('/app/motorizado')
    ) {
      return 'motorizado';
    }
    if (clean === '/appcocina' || clean === '/cocina' || clean.startsWith('/app/cocina')) {
      return 'cocina';
    }
    if (clean === '/apppos' || clean === '/pos' || clean.startsWith('/app/pos')) {
      return 'pos';
    }
    return null;
  }

  const standaloneAppRouteRegex =
    /^\/(appcliente|appmotorizado|appcocina|apppos|motorizado|cocina|pos|app\/(cliente|motorizado|cocina|pos))(\/.*)?$/;

  function injectModulePwaHead(html: string, modulo: AppModule): string {
    const meta = PWA_APP_CATALOG[modulo];
    const safeTitle = meta.name.replace(/&/g, '&amp;');
    let out = html;

    out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
    out = out.replace(
      /<meta\s+name="theme-color"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="theme-color" content="${meta.themeColor}" />`
    );
    out = out.replace(
      /<meta\s+name="apple-mobile-web-app-title"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="apple-mobile-web-app-title" content="${meta.shortName}" />`
    );
    out = out.replace(
      /<link\s+rel="apple-touch-icon"\s+href="[^"]*"\s*\/?>/i,
      `<link rel="apple-touch-icon" href="${meta.appleTouchIcon}" />`
    );
    out = out.replace(
      /<link\s+rel="icon"[^>]*>/i,
      `<link rel="icon" type="image/png" href="${meta.icon192}" />`
    );

    const manifestTag = `<link rel="manifest" href="${meta.manifestUrl}" crossorigin="use-credentials" />`;
    if (/<link\s+[^>]*rel="manifest"[^>]*>/i.test(out)) {
      out = out.replace(/<link\s+[^>]*rel="manifest"[^>]*>/gi, manifestTag);
    } else {
      out = out.replace(/<\/head>/i, `    ${manifestTag}\n  </head>`);
    }

    return out;
  }

  // Vite middleware in dev, static dist in prod
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    // Dedicated standalone PWA entry routes (/appcliente, /appmotorizado, /appcocina, /apppos)
    app.get(standaloneAppRouteRegex, async (req, res, next) => {
      try {
        const modulo = resolveStandaloneModuleFromPath(req.path) || 'cliente';
        const rawHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        const html = injectModulePwaHead(transformed, modulo);
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');

    // Dedicated standalone PWA entry routes in production with module-specific manifest & icons
    app.get(standaloneAppRouteRegex, (req, res) => {
      const modulo = resolveStandaloneModuleFromPath(req.path) || 'cliente';
      const rawHtml = fs.readFileSync(path.join(distPath, 'index.html'), 'utf8');
      const html = injectModulePwaHead(rawHtml, modulo);
      res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
    });

    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Sabor Cervanteño Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
