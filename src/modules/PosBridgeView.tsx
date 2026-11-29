import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  AppModule,
  BootstrapState,
  DeliveryPricingConfig,
  DeliveryQuote,
  DEFAULT_DELIVERY_PRICING,
  DeliveryZone,
  DEFAULT_DELIVERY_ZONES,
  RestaurantSchedule,
  DaySchedule,
  HolidaySchedule,
  DEFAULT_RESTAURANT_SCHEDULE,
  MenuCategory,
  MenuItem,
  MenuModifier,
  Driver,
  DriverShiftClosure,
  PromoBenefitType,
  PromotionMessage,
  PWA_APP_CATALOG,
  calculateDeliveryFee,
  formatCurrency,
  formatPromoBenefitSummary,
  getExtraKmRate,
  getOrderCode,
  getLocalBusinessDateKey,
  formatBusinessDateLabel,
} from '../types.ts';
import {
  syncDriverToFirestore,
  deleteDriverFromFirestore,
  syncDriverShiftToFirestore,
} from '../lib/firestoreSync.ts';
import {
  Printer,
  RefreshCw,
  Megaphone,
  MessageSquare,
  Send,
  Check,
  Server,
  Plus,
  Pencil,
  Trash2,
  X,
  Upload,
  Download,
  FolderPlus,
  UtensilsCrossed,
  Layers,
  RotateCcw,
  Smartphone,
  Copy,
  ExternalLink,
  Sparkles,
  Share2,
  ShieldCheck,
  Store,
  Bike,
  MapPin,
  Search,
  Clock,
  Calendar,
  Phone,
  Mail,
  UserPlus,
  Star,
  CalendarCheck,
  History,
  Gift,
  Percent,
  Tag,
  Pause,
  Play,
} from 'lucide-react';
import { InteractiveMap } from '../components/InteractiveMap.tsx';

interface PosBridgeViewProps {
  data: BootstrapState;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type PosTab = 'menu' | 'motorizados' | 'express' | 'schedule' | 'apps' | 'impresora' | 'pos' | 'promociones' | 'soporte';

interface ProductFormState {
  id?: string;
  name: string;
  description: string;
  categoryId: string;
  price: string;
  cost: string;
  taxRate: string;
  posSku: string;
  commercialCode: string;
  cabysCode: string;
  station: string;
  inventory: string;
  prepMinutes: string;
  image: string;
  active: boolean;
  available: boolean;
  askModifiersOnSelection: boolean;
  modifiers: MenuModifier[];
}

function fileToWebpDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Archivo de imagen inválido.'));
      img.onload = () => {
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/webp', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const PosBridgeView: React.FC<PosBridgeViewProps> = ({ data, onNotify }) => {
  const [activeTab, setActiveTab] = useState<PosTab>('menu');

  // Menu Manager states
  const [menuSearch, setMenuSearch] = useState('');
  const [selectedCatFilter, setSelectedCatFilter] = useState<string>('ALL');
  const [showCategoriesPanel, setShowCategoriesPanel] = useState(false);
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [savingMenu, setSavingMenu] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Driver Profiles Manager states
  const [driverModalOpen, setDriverModalOpen] = useState(false);
  const [editingDriver, setEditingDriver] = useState<Driver | null>(null);
  const [savingDriver, setSavingDriver] = useState(false);
  const [driverForm, setDriverForm] = useState({
    name: '',
    email: '',
    phone: '',
    vehicle: 'Moto Honda Navi 110',
    plate: '',
    online: true,
    notes: '',
  });
  const [todayDateKey, setTodayDateKey] = useState<string>(() => getLocalBusinessDateKey());
  const [shiftCloseTarget, setShiftCloseTarget] = useState<Driver | null>(null);
  const [closingShift, setClosingShift] = useState(false);
  const [posShiftNotes, setPosShiftNotes] = useState('');
  const [posShiftGoOffline, setPosShiftGoOffline] = useState(true);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const nextKey = getLocalBusinessDateKey();
      setTodayDateKey((prev) => (prev === nextKey ? prev : nextKey));
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  const sortedCategories = useMemo(
    () => [...data.categories].sort((a, b) => a.sortOrder - b.sortOrder),
    [data.categories]
  );

  // Category Form
  const [editingCategory, setEditingCategory] = useState<MenuCategory | null>(null);
  const [catName, setCatName] = useState('');
  const [catSortOrder, setCatSortOrder] = useState('1');
  const [catActive, setCatActive] = useState(true);

  // Product Form
  const [prodForm, setProdForm] = useState<ProductFormState>({
    name: '',
    description: '',
    categoryId: sortedCategories[0]?.id || '',
    price: '',
    cost: '',
    taxRate: '0.13',
    posSku: '',
    commercialCode: '',
    cabysCode: '6332000000000',
    station: 'ALL',
    inventory: '100',
    prepMinutes: '12',
    image: '',
    active: true,
    available: true,
    askModifiersOnSelection: false,
    modifiers: [],
  });
  const [newModName, setNewModName] = useState('');
  const [newModPrice, setNewModPrice] = useState('0');

  // Thermal printer form
  const [printerIp, setPrinterIp] = useState(data.printerConfig.ip);
  const [printerPort, setPrinterPort] = useState(String(data.printerConfig.port));
  const [paperWidth, setPaperWidth] = useState<'80mm' | '58mm'>(data.printerConfig.paperWidth);
  const [connectionType, setConnectionType] = useState<'WIFI_TCP_9100' | 'REST_BRIDGE'>(
    data.printerConfig.connectionType
  );
  const [autoPrint, setAutoPrint] = useState(data.printerConfig.autoPrintOnAccept);

  // POS sync config
  const [posName, setPosName] = useState(data.posConfig.posName);
  const [webhookUrl, setWebhookUrl] = useState(data.posConfig.webhookUrl);
  const [sinpePhone, setSinpePhone] = useState(data.posConfig.sinpePhone);
  const [sinpeAccount, setSinpeAccount] = useState(data.posConfig.sinpeAccountName);

  // POS Menu Push tester
  const [newSku, setNewSku] = useState('POL-999');
  const [newName, setNewName] = useState('COMBO FAMILIAR POLLO FRITO');
  const [newCategoryId, setNewCategoryId] = useState(
    sortedCategories.find((c) => c.name.includes('POLLO'))?.id || sortedCategories[0]?.id || ''
  );
  const [newPrice, setNewPrice] = useState('7500');

  // Promotions broadcaster & economic/free-item rules
  const [promoTitle, setPromoTitle] = useState('');
  const [promoMsg, setPromoMsg] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [promoBenefitType, setPromoBenefitType] = useState<PromoBenefitType>('fixed_amount');
  const [promoDiscountAmount, setPromoDiscountAmount] = useState('500');
  const [promoDiscountPercent, setPromoDiscountPercent] = useState('10');
  const [promoMaxDiscount, setPromoMaxDiscount] = useState('');
  const [promoFreeMenuItemId, setPromoFreeMenuItemId] = useState(
    () => data.menu.find((m) => m.active && m.available)?.id || data.menu[0]?.id || ''
  );
  const [promoMinPurchase, setPromoMinPurchase] = useState('8000');
  const [promoAutoApply, setPromoAutoApply] = useState(true);
  const [promoBusyId, setPromoBusyId] = useState<string | null>(null);

  // Support reply
  const [selectedOrderId, setSelectedOrderId] = useState<string>(data.orders[0]?.id || '');
  const [supportReply, setSupportReply] = useState('');

  // Customer App Distribution, OTA Release & Google Play TWA Config
  const [copiedAppId, setCopiedAppId] = useState<AppModule | null>(null);
  const [otaVersion, setOtaVersion] = useState('');
  const [otaNotes, setOtaNotes] = useState('');
  const [publishingOta, setPublishingOta] = useState(false);
  const [playPackageName, setPlayPackageName] = useState(
    data.playStoreConfig?.packageName || 'cr.saborcervanteno.clientes'
  );
  const [playSha256, setPlaySha256] = useState(
    (data.playStoreConfig?.sha256CertFingerprints || []).join('\n')
  );
  const [savingPlayConfig, setSavingPlayConfig] = useState(false);

  // Automatic Express distance pricing & coverage barrier state
  const currentPricing = data.deliveryPricing || DEFAULT_DELIVERY_PRICING;
  const [pricingForm, setPricingForm] = useState<DeliveryPricingConfig>(() => ({
    ...currentPricing,
  }));
  const [savingPricing, setSavingPricing] = useState(false);
  const [simQuery, setSimQuery] = useState('Escuela de Santiago, Paraíso, Cartago');
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<{
    placeName: string;
    address: string;
    quote: DeliveryQuote;
  } | null>(null);

  // Delivery Zones state
  const currentZones = Array.isArray(data.deliveryZones) ? data.deliveryZones : DEFAULT_DELIVERY_ZONES;
  const [zonesForm, setZonesForm] = useState<DeliveryZone[]>(() =>
    JSON.parse(JSON.stringify(currentZones))
  );
  const [savingZones, setSavingZones] = useState(false);
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);

  // Operating Schedule & Holiday Closures state
  const currentSchedule = data.restaurantSchedule || DEFAULT_RESTAURANT_SCHEDULE;
  const [scheduleForm, setScheduleForm] = useState<RestaurantSchedule>(() => ({
    ...currentSchedule,
    weekly: JSON.parse(JSON.stringify(currentSchedule.weekly)),
    holidays: [...(currentSchedule.holidays || [])],
  }));
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [newHolidayDate, setNewHolidayDate] = useState('');
  const [newHolidayName, setNewHolidayName] = useState('');

  const selectedSupportOrder =
    data.orders.find((o) => o.id === selectedOrderId) || data.orders[0];

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    data.menu.forEach((m) => {
      map.set(m.categoryId, (map.get(m.categoryId) || 0) + 1);
    });
    return map;
  }, [data.menu]);

  const filteredProducts = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    return data.menu.filter((item) => {
      const catMatch = selectedCatFilter === 'ALL' || item.categoryId === selectedCatFilter;
      const searchMatch =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.posSku.toLowerCase().includes(q) ||
        (item.commercialCode || '').toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q);
      return catMatch && searchMatch;
    });
  }, [data.menu, selectedCatFilter, menuSearch]);

  const menuStats = useMemo(() => {
    const activeCats = data.categories.filter((c) => c.active).length;
    const outOfStock = data.menu.filter((m) => !m.available).length;
    const inactive = data.menu.filter((m) => !m.active).length;
    return {
      totalProducts: data.menu.length,
      totalCategories: data.categories.length,
      activeCats,
      outOfStock,
      inactive,
    };
  }, [data.categories, data.menu]);

  // Open Create/Edit Category Modal
  const openCreateCategory = () => {
    const nextOrder =
      sortedCategories.reduce((m, c) => Math.max(m, c.sortOrder), 0) + 1;
    setEditingCategory(null);
    setCatName('');
    setCatSortOrder(String(nextOrder));
    setCatActive(true);
    setCategoryModalOpen(true);
  };

  const openEditCategory = (cat: MenuCategory) => {
    setEditingCategory(cat);
    setCatName(cat.name);
    setCatSortOrder(String(cat.sortOrder));
    setCatActive(cat.active);
    setCategoryModalOpen(true);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) return;
    setSavingMenu(true);
    try {
      const url = editingCategory
        ? `/api/categories/${editingCategory.id}`
        : '/api/categories';
      const method = editingCategory ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: catName.trim(),
          sortOrder: Number(catSortOrder) || 1,
          active: catActive,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'Error guardando categoría.', 'error');
        return;
      }
      setCategoryModalOpen(false);
      onNotify(
        editingCategory
          ? `Categoría "${json.category.name}" actualizada.`
          : `Categoría "${json.category.name}" creada.`,
        'success'
      );
    } catch {
      onNotify('Error de conexión guardando categoría.', 'error');
    } finally {
      setSavingMenu(false);
    }
  };

  const handleToggleCategoryActive = async (cat: MenuCategory) => {
    try {
      const res = await fetch(`/api/categories/${cat.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !cat.active }),
      });
      if (res.ok) {
        onNotify(
          !cat.active
            ? `Categoría "${cat.name}" visible en tienda.`
            : `Categoría "${cat.name}" ocultada de la tienda.`,
          'info'
        );
      }
    } catch {
      onNotify('No se pudo actualizar categoría.', 'error');
    }
  };

  const handleDeleteCategory = async (cat: MenuCategory) => {
    try {
      const res = await fetch(`/api/categories/${cat.id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'No se pudo eliminar categoría.', 'error');
        return;
      }
      if (selectedCatFilter === cat.id) setSelectedCatFilter('ALL');
      onNotify(`Categoría "${cat.name}" eliminada.`, 'info');
    } catch {
      onNotify('Error eliminando categoría.', 'error');
    }
  };

  // Open Create/Edit Product Modal
  const openCreateProduct = () => {
    const defaultCat =
      (selectedCatFilter !== 'ALL' ? selectedCatFilter : sortedCategories[0]?.id) || '';
    setProdForm({
      name: '',
      description: '',
      categoryId: defaultCat,
      price: '',
      cost: '',
      taxRate: '0.13',
      posSku: `POL-${Math.floor(100 + Math.random() * 899)}`,
      commercialCode: String(Math.floor(100 + Math.random() * 899)),
      cabysCode: '6332000000000',
      station: 'ALL',
      inventory: '100',
      prepMinutes: '12',
      image: '',
      active: true,
      available: true,
      askModifiersOnSelection: false,
      modifiers: [],
    });
    setNewModName('');
    setNewModPrice('0');
    setProductModalOpen(true);
  };

  const openEditProduct = (item: MenuItem) => {
    setProdForm({
      id: item.id,
      name: item.name,
      description: item.description || '',
      categoryId: item.categoryId,
      price: String(item.price),
      cost: item.cost !== undefined ? String(item.cost) : '',
      taxRate: String(item.taxRate ?? 0.13),
      posSku: item.posSku,
      commercialCode: item.commercialCode || '',
      cabysCode: item.cabysCode || '6332000000000',
      station: item.station || 'ALL',
      inventory: String(item.inventory ?? 100),
      prepMinutes: String(item.prepMinutes || 12),
      image: item.image || '',
      active: item.active,
      available: item.available,
      askModifiersOnSelection: Boolean(item.askModifiersOnSelection),
      modifiers: item.modifiers.map((m) => ({ ...m })),
    });
    setNewModName('');
    setNewModPrice('0');
    setProductModalOpen(true);
  };

  const handleAddModifierToForm = () => {
    if (!newModName.trim()) return;
    setProdForm((prev) => ({
      ...prev,
      askModifiersOnSelection: true,
      modifiers: [
        ...prev.modifiers,
        {
          id: `mod-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          name: newModName.trim(),
          price: Math.max(0, Number(newModPrice) || 0),
        },
      ],
    }));
    setNewModName('');
    setNewModPrice('0');
  };

  const handleRemoveModifierFromForm = (modId: string) => {
    setProdForm((prev) => ({
      ...prev,
      modifiers: prev.modifiers.filter((m) => m.id !== modId),
    }));
  };

  const handleImageFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const webpUrl = await fileToWebpDataUrl(file);
      setProdForm((prev) => ({ ...prev, image: webpUrl }));
      onNotify('Imagen optimizada en formato WebP lista para guardar.', 'success');
    } catch {
      onNotify('No se pudo cargar la imagen seleccionada.', 'error');
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prodForm.name.trim() || prodForm.price === '') return;
    setSavingMenu(true);
    try {
      const url = prodForm.id ? `/api/menu/${prodForm.id}` : '/api/menu';
      const method = prodForm.id ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: prodForm.name.trim(),
          description: prodForm.description.trim(),
          categoryId: prodForm.categoryId,
          price: Number(prodForm.price),
          cost: prodForm.cost !== '' ? Number(prodForm.cost) : undefined,
          taxRate: Number(prodForm.taxRate) || 0.13,
          posSku: prodForm.posSku.trim(),
          commercialCode: prodForm.commercialCode.trim(),
          cabysCode: prodForm.cabysCode.trim(),
          station: prodForm.station,
          inventory: Number(prodForm.inventory) || 0,
          prepMinutes: Number(prodForm.prepMinutes) || 12,
          image: prodForm.image,
          active: prodForm.active,
          available: prodForm.available,
          askModifiersOnSelection: prodForm.askModifiersOnSelection,
          modifiers: prodForm.modifiers,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'No se pudo guardar el producto.', 'error');
        return;
      }
      setProductModalOpen(false);
      onNotify(
        prodForm.id
          ? `"${json.item.name}" actualizado en menú y tienda en vivo.`
          : `"${json.item.name}" agregado al catálogo.`,
        'success'
      );
    } catch {
      onNotify('Error de conexión al guardar producto.', 'error');
    } finally {
      setSavingMenu(false);
    }
  };

  const handleDeleteProduct = async (item: MenuItem) => {
    try {
      const res = await fetch(`/api/menu/${item.id}`, { method: 'DELETE' });
      if (res.ok) {
        onNotify(`Producto "${item.name}" eliminado del menú.`, 'info');
      }
    } catch {
      onNotify('Error eliminando producto.', 'error');
    }
  };

  const handleToggleAvailability = async (item: MenuItem) => {
    try {
      const res = await fetch(`/api/menu/${item.id}/availability`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ available: !item.available }),
      });
      if (res.ok) {
        onNotify(
          !item.available
            ? `"${item.name}" marcado como Disponible.`
            : `"${item.name}" marcado como Agotado en tienda.`,
          'info'
        );
      }
    } catch {
      onNotify('No se pudo actualizar disponibilidad.', 'error');
    }
  };

  const handleToggleProductActive = async (item: MenuItem) => {
    try {
      const res = await fetch(`/api/menu/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !item.active }),
      });
      if (res.ok) {
        onNotify(
          !item.active
            ? `"${item.name}" activado en catálogo.`
            : `"${item.name}" desactivado de la tienda.`,
          'info'
        );
      }
    } catch {
      onNotify('Error cambiando estado del producto.', 'error');
    }
  };

  const handleExportBackupJson = () => {
    const payload = {
      version: '2.0',
      exportedAt: new Date().toISOString(),
      system: data.posSystemName || data.posConfig.posName,
      restaurant: data.posConfig.sinpeAccountName || data.restaurantName,
      taxId: data.restaurantTaxId || '302680311',
      summary: {
        totalCategories: data.categories.length,
        totalProducts: data.menu.length,
        activeProducts: data.menu.filter((m) => m.active).length,
      },
      categories: data.categories,
      products: data.menu.map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description,
        categoryId: m.categoryId,
        price: m.price,
        netPrice: m.netPrice,
        taxRate: m.taxRate ?? 0.13,
        taxAmount: m.taxAmount,
        cost: m.cost,
        sku: m.posSku,
        commercialCode: m.commercialCode,
        cabysCode: m.cabysCode,
        station: m.station || 'ALL',
        inventory: m.inventory ?? 100,
        active: m.active,
        askModifiersOnSelection: Boolean(m.askModifiersOnSelection),
        modifiers: m.modifiers,
        image: m.image || '',
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `respaldo_menu_sabor_cervanteno_${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    onNotify('Respaldo JSON del menú descargado.', 'success');
  };

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const jsonBody = JSON.parse(text);
      const res = await fetch('/api/menu/import-backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(jsonBody),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'Archivo JSON incompatible.', 'error');
        return;
      }
      setSelectedCatFilter('ALL');
      onNotify(
        `Catálogo importado: ${json.categories.length} categorías y ${json.menu.length} productos.`,
        'success'
      );
    } catch {
      onNotify('No se pudo leer el archivo JSON de respaldo.', 'error');
    }
  };

  const handleRestoreAttachedBackup = async () => {
    try {
      const res = await fetch('/api/menu/import-backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resetToAttached: true }),
      });
      const json = await res.json();
      if (res.ok) {
        setSelectedCatFilter('ALL');
        onNotify(
          `Base inicial restaurada (${json.categories.length} categorías · ${json.menu.length} productos).`,
          'success'
        );
      }
    } catch {
      onNotify('Error restaurando el respaldo original.', 'error');
    }
  };

  // Printer / POS / Promos / Support handlers
  const handleSavePrinter = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/printer/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ip: printerIp,
          port: Number(printerPort) || 9100,
          paperWidth,
          connectionType,
          autoPrintOnAccept: autoPrint,
        }),
      });
      if (res.ok) onNotify('Configuración de impresora térmica guardada.', 'success');
    } catch {
      onNotify('Error guardando impresora.', 'error');
    }
  };

  const handleTestPrint = async () => {
    try {
      const res = await fetch('/api/printer/test', { method: 'POST' });
      const json = await res.json();
      if (res.ok) {
        onNotify(
          `Ticket ESC/POS generado (${json.job.escposHexBytes} bytes) · Estado: ${json.job.status}`,
          'success'
        );
      }
    } catch {
      onNotify('Error probando impresora.', 'error');
    }
  };

  const handleSavePosConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/pos/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          posName,
          webhookUrl,
          sinpePhone,
          sinpeAccountName: sinpeAccount,
        }),
      });
      if (res.ok) onNotify('Vínculo API con tu POS actualizado.', 'success');
    } catch {
      onNotify('Error guardando configuración POS.', 'error');
    }
  };

  const handlePushPosMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/pos/sync-menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          posSku: newSku,
          name: newName,
          categoryId: newCategoryId,
          price: Number(newPrice) || 1000,
          available: true,
        }),
      });
      if (res.ok) {
        onNotify(`Producto "${newName}" sincronizado en vivo hacia la tienda del cliente.`, 'success');
      }
    } catch {
      onNotify('Error sincronizando producto desde POS.', 'error');
    }
  };

  const handleSendPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoTitle.trim() || !promoMsg.trim()) return;
    if (promoBenefitType !== 'announcement' && !promoAutoApply && !promoCode.trim()) {
      onNotify('Ingresa un código de cupón o activa la aplicación automática.', 'error');
      return;
    }
    try {
      const res = await fetch('/api/promotions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: promoTitle,
          message: promoMsg,
          promoCode: promoCode.trim() || undefined,
          benefitType: promoBenefitType,
          discountAmount: promoBenefitType === 'fixed_amount' ? Number(promoDiscountAmount) || 0 : 0,
          discountPercent: promoBenefitType === 'percent' ? Number(promoDiscountPercent) || 0 : 0,
          maxDiscountAmount:
            promoBenefitType === 'percent' && promoMaxDiscount.trim()
              ? Number(promoMaxDiscount) || 0
              : undefined,
          freeMenuItemId: promoBenefitType === 'free_item' ? promoFreeMenuItemId : undefined,
          minPurchaseAmount:
            promoBenefitType !== 'announcement' ? Number(promoMinPurchase) || 0 : 0,
          autoApply: promoBenefitType !== 'announcement' ? promoAutoApply : false,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'No se pudo publicar la promoción.', 'error');
        return;
      }
      setPromoTitle('');
      setPromoMsg('');
      setPromoCode('');
      onNotify('Promoción publicada y reglas activas en vivo para clientes.', 'success');
    } catch {
      onNotify('Error enviando promoción.', 'error');
    }
  };

  const handleTogglePromoActive = async (promo: PromotionMessage) => {
    setPromoBusyId(promo.id);
    try {
      const nextActive = promo.active === false;
      const res = await fetch(`/api/promotions/${promo.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: nextActive }),
      });
      if (res.ok) {
        onNotify(
          nextActive ? 'Promoción reactivada en tienda.' : 'Promoción pausada en tienda.',
          'info'
        );
      }
    } catch {
      onNotify('No se pudo actualizar la promoción.', 'error');
    } finally {
      setPromoBusyId(null);
    }
  };

  const handleDeletePromo = async (promoId: string) => {
    setPromoBusyId(promoId);
    try {
      const res = await fetch(`/api/promotions/${promoId}`, { method: 'DELETE' });
      if (res.ok) {
        onNotify('Promoción eliminada.', 'info');
      }
    } catch {
      onNotify('Error al eliminar la promoción.', 'error');
    } finally {
      setPromoBusyId(null);
    }
  };

  const handleSendSupportReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupportOrder || !supportReply.trim()) return;
    try {
      const res = await fetch(`/api/orders/${selectedSupportOrder.id}/support`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender: 'soporte',
          authorName: 'Soporte Sabor Cervanteño',
          text: supportReply,
        }),
      });
      if (res.ok) setSupportReply('');
    } catch {
      onNotify('Error enviando respuesta de soporte.', 'error');
    }
  };

  const suggestedNextVersion = useMemo(() => {
    const current = data.appRelease?.version || '1.0.0';
    const parts = current.split('.').map((n) => parseInt(n, 10));
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
      return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
    }
    return '1.0.1';
  }, [data.appRelease?.version]);

  const handleCopyAppUrl = async (mod: AppModule) => {
    const fullUrl = `${window.location.origin}${PWA_APP_CATALOG[mod].path}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedAppId(mod);
      setTimeout(() => setCopiedAppId(null), 2200);
      onNotify(`Enlace de ${PWA_APP_CATALOG[mod].shortName} copiado al portapapeles.`, 'success');
    } catch {
      onNotify(`Copia este enlace: ${fullUrl}`, 'info');
    }
  };

  const handlePublishOtaUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setPublishingOta(true);
    try {
      const res = await fetch('/api/app/publish-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: otaVersion.trim() || suggestedNextVersion,
          notes:
            otaNotes.trim() ||
            'Nueva versión lista con mejoras en el menú y entregas Express.',
          targetModules: ['cliente', 'motorizado', 'cocina', 'pos'],
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'Error publicando actualización OTA.', 'error');
        return;
      }
      setOtaVersion('');
      setOtaNotes('');
      onNotify(
        `Actualización v${json.appRelease.version} enviada en vivo a los celulares de clientes.`,
        'success'
      );
    } catch {
      onNotify('Error de conexión publicando actualización OTA.', 'error');
    } finally {
      setPublishingOta(false);
    }
  };

  const handleSavePlayStoreConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPlayConfig(true);
    try {
      const res = await fetch('/api/app/playstore-config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packageName: playPackageName.trim(),
          sha256CertFingerprints: playSha256,
        }),
      });
      if (res.ok) {
        onNotify(
          'Configuración Digital Asset Links (/.well-known/assetlinks.json) guardada para Google Play.',
          'success'
        );
      } else {
        onNotify('No se pudo guardar la configuración de Google Play.', 'error');
      }
    } catch {
      onNotify('Error de conexión guardando configuración de tiendas.', 'error');
    } finally {
      setSavingPlayConfig(false);
    }
  };

  const handleSaveDeliveryPricing = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPricing(true);
    try {
      const res = await fetch('/api/delivery/pricing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pricingForm),
      });
      if (res.ok) {
        onNotify(
          'Tarifa Express por kilometraje y barrera de cobertura actualizadas en vivo.',
          'success'
        );
      } else {
        onNotify('No se pudo guardar la tarifa Express.', 'error');
      }
    } catch {
      onNotify('Error de conexión guardando tarifa Express.', 'error');
    } finally {
      setSavingPricing(false);
    }
  };

  const handleSaveZones = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingZones(true);
    try {
      const res = await fetch('/api/delivery/zones', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zones: zonesForm }),
      });
      if (res.ok) {
        onNotify('Zonas de entrega geográficas y precios actualizados en vivo.', 'success');
      } else {
        onNotify('No se pudieron guardar las zonas de entrega.', 'error');
      }
    } catch {
      onNotify('Error de conexión guardando zonas de entrega.', 'error');
    } finally {
      setSavingZones(false);
    }
  };

  const handleAddZone = () => {
    const newZ: DeliveryZone = {
      id: `zone_${Date.now()}`,
      name: 'Nueva Zona',
      fee: 1500,
      center: { lat: data.restaurantCoords.lat + 0.005, lng: data.restaurantCoords.lng + 0.005 },
      radiusKm: 1.2,
      color: '#3B82F6',
    };
    setZonesForm((prev) => [...prev, newZ]);
  };

  const handleRemoveZone = (id: string) => {
    setZonesForm((prev) => prev.filter((z) => z.id !== id));
  };

  const handleSimulateRoute = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = simQuery.trim();
    if (!q) return;
    setSimLoading(true);
    try {
      const searchRes = await fetch(`/api/geocode/search?q=${encodeURIComponent(q)}`);
      if (!searchRes.ok) {
        onNotify('No se pudo buscar ese destino en Google Maps.', 'error');
        return;
      }
      const searchJson = (await searchRes.json()) as {
        results?: Array<{
          name: string;
          formattedAddress: string;
          coords: { lat: number; lng: number };
        }>;
      };
      const first = searchJson.results?.[0];
      if (!first) {
        onNotify('No se encontró ese lugar. Intenta agregar "Cartago" o "Paraíso".', 'info');
        return;
      }
      const quoteRes = await fetch(
        `/api/delivery/quote?lat=${encodeURIComponent(first.coords.lat)}&lng=${encodeURIComponent(first.coords.lng)}`
      );
      if (quoteRes.ok) {
        const quoteJson = (await quoteRes.json()) as { quote: DeliveryQuote };
        setSimResult({
          placeName: first.name,
          address: first.formattedAddress,
          quote: quoteJson.quote,
        });
      }
    } catch {
      onNotify('Error simulando ruta en Google Maps.', 'error');
    } finally {
      setSimLoading(false);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSchedule(true);
    try {
      const res = await fetch('/api/schedule', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(scheduleForm),
      });
      if (res.ok) {
        onNotify('Horario de atención y feriados actualizados en tiempo real.', 'success');
      } else {
        onNotify('No se pudo guardar la programación de horarios.', 'error');
      }
    } catch {
      onNotify('Error de conexión guardando horarios.', 'error');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleAddHoliday = () => {
    if (!newHolidayDate || !newHolidayName.trim()) {
      onNotify('Ingresa la fecha y el nombre del día festivo.', 'error');
      return;
    }
    const newH: HolidaySchedule = {
      id: `hol_${Date.now()}`,
      date: newHolidayDate,
      name: newHolidayName.trim(),
      closed: true,
    };
    setScheduleForm((prev) => ({
      ...prev,
      holidays: [...prev.holidays, newH],
    }));
    setNewHolidayDate('');
    setNewHolidayName('');
  };

  const handleRemoveHoliday = (id: string) => {
    setScheduleForm((prev) => ({
      ...prev,
      holidays: prev.holidays.filter((h) => h.id !== id),
    }));
  };

  const openCreateDriverModal = () => {
    setEditingDriver(null);
    setDriverForm({
      name: '',
      email: '',
      phone: '',
      vehicle: 'Moto Express',
      plate: '',
      online: true,
      notes: '',
    });
    setDriverModalOpen(true);
  };

  const openEditDriverModal = (drv: Driver) => {
    setEditingDriver(drv);
    setDriverForm({
      name: drv.name || '',
      email: drv.email || '',
      phone: drv.phone || '',
      vehicle: drv.vehicle || '',
      plate: drv.plate || '',
      online: Boolean(drv.online),
      notes: drv.notes || '',
    });
    setDriverModalOpen(true);
  };

  const handleSaveDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!driverForm.name.trim() || !driverForm.email.trim() || !driverForm.phone.trim()) {
      onNotify('Nombre, correo electrónico y teléfono son obligatorios.', 'error');
      return;
    }
    setSavingDriver(true);
    try {
      const url = editingDriver ? `/api/drivers/${editingDriver.id}` : '/api/drivers';
      const method = editingDriver ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: driverForm.name.trim(),
          email: driverForm.email.trim().toLowerCase(),
          phone: driverForm.phone.trim(),
          vehicle: driverForm.vehicle.trim() || 'Moto Express',
          plate: driverForm.plate.trim().toUpperCase() || 'PENDIENTE',
          online: driverForm.online,
          notes: driverForm.notes.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'No se pudo guardar el motorizado.', 'error');
        return;
      }
      if (json.driver) {
        syncDriverToFirestore(json.driver as Driver).catch(() => {});
      }
      setDriverModalOpen(false);
      onNotify(
        editingDriver
          ? `Motorizado ${driverForm.name.trim()} actualizado correctamente.`
          : `Motorizado ${driverForm.name.trim()} registrado y disponible en Express.`,
        'success'
      );
    } catch {
      onNotify('Error de conexión guardando perfil del motorizado.', 'error');
    } finally {
      setSavingDriver(false);
    }
  };

  const handleToggleDriverOnline = async (drv: Driver) => {
    try {
      const res = await fetch(`/api/drivers/${drv.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ online: !drv.online }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.driver) {
          syncDriverToFirestore(json.driver as Driver).catch(() => {});
        }
        onNotify(
          !drv.online ? `${drv.name} activado para despachos.` : `${drv.name} puesto fuera de línea.`,
          'info'
        );
      }
    } catch {
      onNotify('Error cambiando estado del motorizado.', 'error');
    }
  };

  const handleDeleteDriver = async (drv: Driver) => {
    try {
      const res = await fetch(`/api/drivers/${drv.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotify(json.error || 'No se pudo eliminar el motorizado.', 'error');
        return;
      }
      deleteDriverFromFirestore(drv.id).catch(() => {});
      onNotify(`Motorizado ${drv.name} eliminado.`, 'info');
    } catch {
      onNotify('Error de conexión al eliminar motorizado.', 'error');
    }
  };

  const driverTodayStatsMap = useMemo(() => {
    const settledByDriver = new Map<string, Set<string>>();
    (data.shiftClosures || [])
      .filter((s) => s.businessDate === todayDateKey)
      .forEach((s) => {
        if (!settledByDriver.has(s.driverId)) settledByDriver.set(s.driverId, new Set());
        const set = settledByDriver.get(s.driverId)!;
        s.orderIds.forEach((oid) => set.add(oid));
      });

    const stats = new Map<
      string,
      { tripsCount: number; totalEarnings: number; cashToSettle: number; sinpeTotal: number; cardTotal: number }
    >();
    data.drivers.forEach((drv) => {
      const settled = settledByDriver.get(drv.id);
      const completedToday = data.orders.filter(
        (o) =>
          o.status === 'ENTREGADO' &&
          o.mode === 'express' &&
          o.driverId === drv.id &&
          getLocalBusinessDateKey(o.deliveredAt || o.updatedAt || o.createdAt) === todayDateKey &&
          !(settled && settled.has(o.id))
      );
      stats.set(drv.id, {
        tripsCount: completedToday.length,
        totalEarnings: completedToday.reduce((sum, o) => sum + o.driverEarnings, 0),
        cashToSettle: completedToday
          .filter((o) => o.payment.method === 'efectivo')
          .reduce((sum, o) => sum + o.total, 0),
        sinpeTotal: completedToday
          .filter((o) => o.payment.method === 'sinpe')
          .reduce((sum, o) => sum + o.total, 0),
        cardTotal: completedToday
          .filter((o) => o.payment.method === 'tarjeta_entrega' || o.payment.method === 'tarjeta_online')
          .reduce((sum, o) => sum + o.total, 0),
      });
    });
    return stats;
  }, [data.drivers, data.orders, data.shiftClosures, todayDateKey]);

  const handleOpenCloseShiftModal = (drv: Driver) => {
    setShiftCloseTarget(drv);
    setPosShiftNotes('');
    setPosShiftGoOffline(true);
  };

  const handlePosCloseDriverShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shiftCloseTarget || closingShift) return;
    setClosingShift(true);
    try {
      const res = await fetch(`/api/drivers/${shiftCloseTarget.id}/close-shift`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessDate: todayDateKey,
          goOffline: posShiftGoOffline,
          notes: posShiftNotes.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'No se pudo cerrar la jornada del motorizado.', 'error');
        return;
      }
      if (json.closure) {
        syncDriverShiftToFirestore(json.closure as DriverShiftClosure).catch(() => {});
      }
      onNotify(
        `Jornada de ${shiftCloseTarget.name} cerrada (${formatBusinessDateLabel(todayDateKey)}): ${json.closure?.tripsCount ?? 0} entregas liquidadas.`,
        'success'
      );
      setShiftCloseTarget(null);
      setPosShiftNotes('');
    } catch {
      onNotify('Error de conexión cerrando la jornada del motorizado.', 'error');
    } finally {
      setClosingShift(false);
    }
  };

  const previewExtraKmRate = getExtraKmRate(pricingForm);
  const previewPriceNum = Math.max(0, Number(prodForm.price) || 0);
  const previewTaxRate = Number(prodForm.taxRate) || 0;
  const previewNet = Number((previewPriceNum / (1 + previewTaxRate)).toFixed(2));
  const previewTax = Number((previewPriceNum - previewNet).toFixed(2));

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#171614]">
      <div className="border-b border-[#E5E2DC] bg-white px-4 sm:px-6 py-3">
        <div className="mx-auto flex max-w-7xl items-center gap-1.5 overflow-x-auto">
          {[
            { id: 'menu', label: `Gestor de Menú (${data.menu.length})` },
            { id: 'motorizados', label: `Motorizados (${data.drivers.length})` },
            { id: 'express', label: 'Tarifa Express & Cobertura' },
            { id: 'schedule', label: 'Horarios & Festivos' },
            { id: 'apps', label: 'App Clientes & Tiendas' },
            { id: 'impresora', label: 'Impresora Red / REST' },
            { id: 'pos', label: 'API Puente POS & SINPE' },
            { id: 'promociones', label: 'Mensajes y Promociones' },
            { id: 'soporte', label: 'Mesa de Soporte en Vivo' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as PosTab)}
              className={`px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'bg-[#171614] text-white'
                  : 'text-[#5C5852] hover:bg-[#EFECE6] hover:text-[#171614]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-8">
        {/* TAB 0: GESTOR DE MENÚ (CATEGORÍAS Y PRODUCTOS DEL POS) */}
        {activeTab === 'menu' && (
          <div className="space-y-6">
            {/* Header & Quick Actions */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-xl border border-[#E5E2DC] bg-white p-6">
              <div className="space-y-1">
                <p className="text-xs font-mono text-[#5C5852]">
                  {data.posSystemName || data.posConfig.posName} · Cédula {data.restaurantTaxId || '302680311'}
                </p>
                <h1 className="font-display text-2xl font-bold text-[#171614]">
                  Gestor de Menú y Categorías
                </h1>
                <p className="text-xs text-[#5C5852] tabular-nums">
                  {menuStats.totalCategories} categorías ({menuStats.activeCats} activas) ·{' '}
                  {menuStats.totalProducts} productos · {menuStats.outOfStock} agotados ·{' '}
                  {menuStats.inactive} ocultos
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleImportBackupFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => setShowCategoriesPanel((v) => !v)}
                  className="flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-3.5 py-2 text-xs font-semibold text-[#171614] hover:bg-[#F8F7F4] whitespace-nowrap shrink-0"
                >
                  <Layers className="h-3.5 w-3.5 text-[#D94E28]" />
                  {showCategoriesPanel ? 'Ocultar Categorías' : 'Administrar Categorías'}
                </button>
                <button
                  type="button"
                  onClick={openCreateCategory}
                  className="flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-3.5 py-2 text-xs font-semibold text-[#171614] hover:bg-[#F8F7F4] whitespace-nowrap shrink-0"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-[#171614]" />
                  Nueva Categoría
                </button>
                <button
                  type="button"
                  onClick={handleExportBackupJson}
                  className="flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-3.5 py-2 text-xs font-semibold text-[#171614] hover:bg-[#F8F7F4] whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar JSON
                </button>
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-3.5 py-2 text-xs font-semibold text-[#171614] hover:bg-[#F8F7F4] whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Importar JSON
                </button>
                <button
                  type="button"
                  onClick={handleRestoreAttachedBackup}
                  title="Restaurar respaldo original adjunto de Pollo Frito Sabor Cervanteño"
                  className="flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-xs font-medium text-[#5C5852] hover:text-[#171614] hover:bg-[#F8F7F4] whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restaurar Base
                </button>
                <button
                  type="button"
                  onClick={openCreateProduct}
                  className="flex items-center gap-1.5 rounded-lg bg-[#D94E28] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BF3F1D] transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Nuevo Producto
                </button>
              </div>
            </div>

            {/* Categories Management Table (Collapsible) */}
            {showCategoriesPanel && (
              <section className="rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold">
                    Categorías del Catálogo ({sortedCategories.length})
                  </h2>
                  <button
                    type="button"
                    onClick={openCreateCategory}
                    className="flex items-center gap-1.5 rounded-lg bg-[#171614] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#D94E28]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Agregar Categoría
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E2DC] bg-[#F8F7F4] text-[#5C5852]">
                      <tr>
                        <th className="px-3 py-2.5">Orden</th>
                        <th className="px-3 py-2.5">Nombre de Categoría</th>
                        <th className="px-3 py-2.5">ID POS</th>
                        <th className="px-3 py-2.5 text-right">Productos</th>
                        <th className="px-3 py-2.5">Visibilidad Tienda</th>
                        <th className="px-3 py-2.5 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0EDE7]">
                      {sortedCategories.map((cat) => {
                        const count = categoryCounts.get(cat.id) || 0;
                        return (
                          <tr key={cat.id} className="hover:bg-[#FAF9F6]">
                            <td className="px-3 py-2.5 font-mono tabular-nums font-semibold">
                              {cat.sortOrder}
                            </td>
                            <td className="px-3 py-2.5 font-semibold text-[#171614]">
                              {cat.name}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-[#6B665F]">
                              {cat.id}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                              {count}
                            </td>
                            <td className="px-3 py-2.5">
                              <button
                                type="button"
                                onClick={() => handleToggleCategoryActive(cat)}
                                className={`rounded px-2 py-1 text-[11px] font-semibold ${
                                  cat.active
                                    ? 'bg-[#DCFCE7] text-[#15803D]'
                                    : 'bg-[#F3F4F6] text-[#6B7280]'
                                }`}
                              >
                                {cat.active ? 'Visible' : 'Oculta'}
                              </button>
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditCategory(cat)}
                                  className="rounded border border-[#E5E2DC] px-2.5 py-1 text-[11px] font-medium hover:bg-[#EFECE6]"
                                >
                                  Editar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCategory(cat)}
                                  className="rounded border border-[#FCA5A5] px-2 py-1 text-[11px] font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                                  title={
                                    count > 0
                                      ? 'Vacía la categoría antes de eliminarla'
                                      : 'Eliminar categoría'
                                  }
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* Category Tabs + Product Search */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedCatFilter('ALL')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    selectedCatFilter === 'ALL'
                      ? 'bg-[#D94E28] text-white'
                      : 'bg-white border border-[#E5E2DC] text-[#5C5852] hover:text-[#171614]'
                  }`}
                >
                  Todas ({data.menu.length})
                </button>
                {sortedCategories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCatFilter(cat.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                      selectedCatFilter === cat.id
                        ? 'bg-[#D94E28] text-white'
                        : 'bg-white border border-[#E5E2DC] text-[#5C5852] hover:text-[#171614]'
                    }`}
                  >
                    {cat.name} ({categoryCounts.get(cat.id) || 0})
                  </button>
                ))}
              </div>

              <input
                type="search"
                value={menuSearch}
                onChange={(e) => setMenuSearch(e.target.value)}
                placeholder="Buscar por nombre, SKU o código..."
                className="w-full md:w-72 rounded-lg border border-[#E5E2DC] bg-white px-3.5 py-2 text-xs sm:text-sm focus:border-[#D94E28] focus:outline-none"
              />
            </div>

            {/* Products Table */}
            <div className="overflow-x-auto rounded-xl border border-[#E5E2DC] bg-white">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="border-b border-[#E5E2DC] bg-[#F8F7F4] text-xs font-semibold text-[#5C5852]">
                  <tr>
                    <th className="px-4 py-3">Producto</th>
                    <th className="px-4 py-3">Categoría</th>
                    <th className="px-4 py-3">SKU / Cód.</th>
                    <th className="px-4 py-3 text-right">Precio POS</th>
                    <th className="px-4 py-3 text-right">Inv.</th>
                    <th className="px-4 py-3">Cocina</th>
                    <th className="px-4 py-3">Tienda</th>
                    <th className="px-4 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EDE7]">
                  {filteredProducts.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-12 text-center text-xs text-[#6B665F]">
                        No hay productos que coincidan con el filtro seleccionado.
                      </td>
                    </tr>
                  ) : (
                    filteredProducts.map((item) => (
                      <tr key={item.id} className="hover:bg-[#FAF9F6]">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3 min-w-[220px]">
                            <div className="h-11 w-11 rounded-lg border border-[#E5E2DC] bg-[#EFECE6] overflow-hidden shrink-0 flex items-center justify-center">
                              {item.image ? (
                                <img
                                  src={item.image}
                                  alt={item.name}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <UtensilsCrossed className="h-4 w-4 text-[#8C877E]" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-[#171614] truncate">{item.name}</p>
                              <p className="text-[11px] text-[#6B665F] tabular-nums">
                                {item.modifiers.length > 0
                                  ? `${item.modifiers.length} modificadores`
                                  : 'Sin modificadores'}{' '}
                                · {item.station || 'ALL'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs font-medium text-[#5C5852] whitespace-nowrap">
                          {item.category}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-[#5C5852] whitespace-nowrap tabular-nums">
                          {item.posSku}
                          {item.commercialCode ? ` · ${item.commercialCode}` : ''}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <p className="font-mono font-semibold text-[#171614] tabular-nums">
                            {formatCurrency(item.price)}
                          </p>
                          {item.netPrice !== undefined && (
                            <p className="font-mono text-[10px] text-[#6B665F] tabular-nums">
                              Neto {formatCurrency(item.netPrice)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#5C5852]">
                          {item.inventory ?? 0}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleToggleAvailability(item)}
                            className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              item.available
                                ? 'bg-[#DCFCE7] text-[#15803D] hover:bg-[#BBF7D0]'
                                : 'bg-[#FEE2E2] text-[#B91C1C] hover:bg-[#FECACA]'
                            }`}
                          >
                            {item.available ? 'Disponible' : 'Agotado'}
                          </button>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleToggleProductActive(item)}
                            className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              item.active
                                ? 'bg-[#EFECE6] text-[#171614] hover:bg-[#E5E2DC]'
                                : 'bg-[#F3F4F6] text-[#6B7280]'
                            }`}
                          >
                            {item.active ? 'Activo' : 'Oculto'}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditProduct(item)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#E5E2DC] px-2.5 py-1.5 text-xs font-medium hover:bg-[#EFECE6]"
                            >
                              <Pencil className="h-3 w-3" />
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteProduct(item)}
                              className="inline-flex items-center justify-center rounded-md border border-[#FCA5A5] p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
                              title="Eliminar producto"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 0B: APP INSTALABLE DE CLIENTES, ACCESOS DEL EQUIPO, OTA Y TIENDAS */}
        {activeTab === 'apps' && (
          <div className="space-y-6">
            {/* Hero: Single Focused Customer App */}
            {(() => {
              const clientApp = PWA_APP_CATALOG.cliente;
              const clientFullUrl =
                typeof window !== 'undefined'
                  ? `${window.location.origin}${clientApp.path}`
                  : clientApp.path;
              const waClientText = encodeURIComponent(
                `¡Pide Pollo Frito Sabor Cervanteño desde nuestra App! Ábrela en Chrome o Safari e instálala en tu celular: ${clientFullUrl}`
              );
              const isClientCopied = copiedAppId === 'cliente';

              return (
                <div className="rounded-2xl border-2 border-[#D94E28]/30 bg-white p-6 space-y-5">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-start gap-4">
                      <img
                        src={clientApp.icon192}
                        alt={clientApp.shortName}
                        className="h-16 w-16 rounded-2xl border border-[#E5E2DC] shadow-sm shrink-0"
                      />
                      <div className="space-y-1">
                        <span className="inline-block text-[11px] font-bold uppercase tracking-wide text-[#D94E28]">
                          App Principal Instalable · Android e iPhone
                        </span>
                        <h1 className="font-display text-2xl font-bold text-[#171614] leading-tight">
                          {clientApp.name} ({clientApp.shortName})
                        </h1>
                        <p className="text-xs text-[#5C5852] max-w-2xl leading-relaxed">
                          Un solo enlace oficial y un solo manifiesto para tus clientes — cero enredos al instalar. Al abrirla desde el ícono instalado, el cliente ve únicamente la tienda (nunca ve Cocina, Motorizado ni POS).
                        </p>
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] px-4 py-3 shrink-0">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5C5852]">
                        Versión activa
                      </p>
                      <p className="font-mono text-lg font-extrabold text-[#171614]">
                        v{data.appRelease?.version || '1.0.0'}
                      </p>
                      <p className="text-[11px] text-[#6B665F]">
                        {data.appRelease?.publishedAt
                          ? new Date(data.appRelease.publishedAt).toLocaleDateString('es-CR')
                          : 'Activa'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                    <div className="flex-1 rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0">
                      <code className="text-xs font-mono text-[#171614] truncate">
                        {clientFullUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopyAppUrl('cliente')}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5E2DC] bg-white px-3 py-1.5 text-xs font-semibold text-[#171614] hover:bg-[#EFECE6] shrink-0 cursor-pointer"
                      >
                        {isClientCopied ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[#15803D]" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Copiar enlace
                          </>
                        )}
                      </button>
                    </div>

                    <a
                      href={clientApp.path}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#D94E28] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#BF3F1D] whitespace-nowrap"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Probar App Cliente
                    </a>
                    <a
                      href={`https://wa.me/?text=${waClientText}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5E2DC] bg-white px-4 py-2.5 text-xs font-semibold text-[#171614] hover:bg-[#EFECE6] whitespace-nowrap"
                    >
                      <Share2 className="h-3.5 w-3.5 text-[#15803D]" />
                      Compartir por WhatsApp
                    </a>
                  </div>
                </div>
              );
            })()}

            {/* Internal Team Web Consoles (No installation needed — work as one connected system) */}
            <div className="rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
              <div className="space-y-1">
                <h2 className="font-display text-lg font-bold text-[#171614] flex items-center gap-2">
                  <Smartphone className="h-5 w-5 text-[#171614]" />
                  Accesos Web del Equipo (Sin instalar apps aparte)
                </h2>
                <p className="text-xs text-[#5C5852]">
                  Cocina, tus 2–3 motorizados y POS trabajan conectados en vivo como un solo ente con la App de Clientes, directamente desde el navegador.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {(['cocina', 'motorizado', 'pos'] as AppModule[]).map((modId) => {
                  const mod = PWA_APP_CATALOG[modId];
                  const fullUrl =
                    typeof window !== 'undefined'
                      ? `${window.location.origin}${mod.path}`
                      : mod.path;
                  const isCopied = copiedAppId === modId;

                  return (
                    <div
                      key={modId}
                      className="rounded-xl border border-[#E5E2DC] bg-[#FAF9F6] p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-[11px] font-bold uppercase tracking-wide"
                            style={{ color: mod.themeColor }}
                          >
                            {mod.audience}
                          </span>
                          <code className="text-[11px] font-mono text-[#6B665F]">{mod.path}</code>
                        </div>
                        <h3 className="font-display text-base font-bold text-[#171614]">
                          {mod.shortName}
                        </h3>
                        <p className="text-xs text-[#5C5852] leading-relaxed">{mod.description}</p>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <a
                          href={mod.path}
                          target="_blank"
                          rel="noreferrer"
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#171614] px-3 py-2 text-xs font-semibold text-white hover:bg-[#D94E28] transition-colors whitespace-nowrap"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Abrir {mod.shortName}
                        </a>
                        <button
                          type="button"
                          onClick={() => handleCopyAppUrl(modId)}
                          title={fullUrl}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-xs font-semibold text-[#171614] hover:bg-[#EFECE6] cursor-pointer"
                        >
                          {isCopied ? (
                            <Check className="h-3.5 w-3.5 text-[#15803D]" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* OTA Instant Update Publisher + Google Play / App Store Readiness */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={handlePublishOtaUpdate}
                className="lg:col-span-6 rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold flex items-center gap-2">
                    <Sparkles className="h-5 w-5 text-[#D94E28]" />
                    Actualización Instantánea OTA
                  </h2>
                  <span className="font-mono text-xs text-[#5C5852]">
                    v{data.appRelease?.version || '1.0.0'}
                  </span>
                </div>

                <p className="text-xs text-[#5C5852] leading-relaxed">
                  Publica la nueva versión de referencia en segundo plano para mantener sincronizadas las apps instaladas sin mostrar avisos emergentes ni requerir reinstalación.
                </p>

                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Nueva versión
                  </label>
                  <input
                    type="text"
                    value={otaVersion}
                    onChange={(e) => setOtaVersion(e.target.value)}
                    placeholder={suggestedNextVersion}
                    className="w-full sm:w-44 rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Mensaje de la actualización para el cliente
                  </label>
                  <textarea
                    rows={3}
                    value={otaNotes}
                    onChange={(e) => setOtaNotes(e.target.value)}
                    placeholder="Ej. Nuevos combos de Pollo Frito y mejoras en el mapa Express."
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={publishingOta}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#D94E28] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#BF3F1D] transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-4 w-4 ${publishingOta ? 'animate-spin' : ''}`} />
                  {publishingOta
                    ? 'Enviando aviso...'
                    : `Publicar v${otaVersion.trim() || suggestedNextVersion} a clientes`}
                </button>
              </form>

              {/* Google Play & App Store Readiness */}
              <form
                onSubmit={handleSavePlayStoreConfig}
                className="lg:col-span-6 rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold flex items-center gap-2">
                    <Store className="h-5 w-5 text-[#15803D]" />
                    Listo para Google Play &amp; App Store
                  </h2>
                </div>

                <p className="text-xs text-[#5C5852] leading-relaxed">
                  Tu App de Clientes ya cuenta con <strong>Política de Privacidad pública</strong> (requisito obligatorio de Google y Apple) y verificación <strong>Digital Asset Links</strong> para subirla a Google Play con PWABuilder / TWA sin barra de navegador.
                </p>

                <div className="flex flex-wrap gap-2">
                  <a
                    href="/privacidad"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-3 py-2 text-xs font-semibold text-[#171614] hover:bg-[#EFECE6]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[#15803D]" />
                    Ver /privacidad
                  </a>
                  <a
                    href="/.well-known/assetlinks.json"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-3 py-2 text-xs font-mono font-semibold text-[#171614] hover:bg-[#EFECE6]"
                  >
                    /.well-known/assetlinks.json
                  </a>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Android Package Name (Google Play)
                  </label>
                  <input
                    type="text"
                    value={playPackageName}
                    onChange={(e) => setPlayPackageName(e.target.value)}
                    placeholder="cr.saborcervanteno.clientes"
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Huella SHA-256 de firma de Google Play (opcional hasta publicar)
                  </label>
                  <textarea
                    rows={2}
                    value={playSha256}
                    onChange={(e) => setPlaySha256(e.target.value)}
                    placeholder="AA:BB:CC:DD:... (se obtiene en Google Play Console → Integridad de la app)"
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-xs focus:border-[#D94E28] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingPlayConfig}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#171614] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#D94E28] transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  {savingPlayConfig ? 'Guardando...' : 'Guardar configuración Google Play'}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* TAB 1: THERMAL NETWORK PRINTER REST + ESC/POS */}
        {activeTab === 'impresora' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 space-y-6">
              <form
                onSubmit={handleSavePrinter}
                className="rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-bold flex items-center gap-2">
                    <Printer className="h-5 w-5 text-[#D94E28]" />
                    Impresora Térmica Wi-Fi / Red
                  </h2>
                  <span className="text-xs font-mono text-[#5C5852]">ESC/POS · REST</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-[#5C5852] mb-1">
                      IP de Impresora en Red Local
                    </label>
                    <input
                      type="text"
                      value={printerIp}
                      onChange={(e) => setPrinterIp(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5C5852] mb-1">
                      Puerto TCP
                    </label>
                    <input
                      type="number"
                      value={printerPort}
                      onChange={(e) => setPrinterPort(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#5C5852] mb-1">
                      Ancho de Rollo Térmico
                    </label>
                    <select
                      value={paperWidth}
                      onChange={(e) => setPaperWidth(e.target.value as '80mm' | '58mm')}
                      className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-sm"
                    >
                      <option value="80mm">80mm (42 columnas)</option>
                      <option value="58mm">58mm (32 columnas)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5C5852] mb-1">
                      Modo de Despacho
                    </label>
                    <select
                      value={connectionType}
                      onChange={(e) =>
                        setConnectionType(e.target.value as 'WIFI_TCP_9100' | 'REST_BRIDGE')
                      }
                      className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-sm"
                    >
                      <option value="REST_BRIDGE">API REST Print Bridge (/api/printer/queue)</option>
                      <option value="WIFI_TCP_9100">Socket TCP Directo (Puerto 9100)</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-center justify-between rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3 text-xs cursor-pointer">
                  <span className="font-semibold text-[#171614]">
                    Imprimir automáticamente al aceptar pedido en Cocina
                  </span>
                  <input
                    type="checkbox"
                    checked={autoPrint}
                    onChange={(e) => setAutoPrint(e.target.checked)}
                    className="h-4 w-4 accent-[#D94E28]"
                  />
                </label>

                <div className="flex flex-wrap gap-3 pt-1">
                  <button
                    type="submit"
                    className="rounded-lg bg-[#171614] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#2F2D29]"
                  >
                    Guardar Configuración
                  </button>
                  <button
                    type="button"
                    onClick={handleTestPrint}
                    className="rounded-lg bg-[#D94E28] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#BF3F1D]"
                  >
                    Probar Impresión ESC/POS
                  </button>
                </div>
              </form>

              <div className="rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-3">
                <h3 className="font-display text-base font-bold">
                  Cola de Impresión REST ({data.printLogs.length})
                </h3>
                <p className="text-xs text-[#5C5852]">
                  Tu agente local o impresora CloudPRNT consulta{' '}
                  <code className="font-mono bg-[#EFECE6] px-1.5 py-0.5 rounded">
                    GET /api/printer/queue
                  </code>{' '}
                  para imprimir sin intervención manual en cuanto el cocinero pulsa Aceptar.
                </p>

                {data.printLogs.length === 0 ? (
                  <p className="text-xs text-[#6B665F] py-4">
                    Acepta un pedido en Cocina KDS o presiona "Probar Impresión ESC/POS" para ver
                    los trabajos generados.
                  </p>
                ) : (
                  <div className="divide-y divide-[#F0EDE7] max-h-64 overflow-y-auto">
                    {data.printLogs.map((job) => (
                      <div key={job.id} className="py-2.5 text-xs space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold">
                            {job.kitchenCode || `Pedido #${job.orderNumber}`} · {job.paperWidth}
                          </span>
                          <span className="font-semibold text-[#15803D]">{job.status}</span>
                        </div>
                        <p className="text-[#5C5852]">{job.detail}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-6 rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold">
                  Vista Previa del Ticket Térmico Generado
                </h3>
                <span className="text-xs font-mono text-[#5C5852]">
                  {data.printLogs[0]
                    ? `${data.printLogs[0].escposHexBytes} bytes ESC/POS`
                    : 'Listo'}
                </span>
              </div>

              <div className="flex justify-center bg-[#EFECE6] rounded-xl p-6 border border-[#E5E2DC]">
                <pre className="w-full max-w-[360px] bg-white p-5 font-mono text-[11px] leading-relaxed text-[#171614] shadow-sm border border-[#E5E2DC] overflow-x-auto whitespace-pre-wrap">
                  {data.printLogs[0]?.escposPreview ||
                    'Aún no hay tickets impresos en esta sesión.\nAcepta un pedido en Cocina o haz clic en "Probar Impresión ESC/POS" para generar la comanda térmica automática.'}
                </pre>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: POS API INTEGRATION & SINPE */}
        {activeTab === 'pos' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 space-y-6">
              <form
                onSubmit={handleSavePosConfig}
                className="rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4"
              >
                <h2 className="font-display text-lg font-bold flex items-center gap-2">
                  <Server className="h-5 w-5 text-[#D94E28]" />
                  Conexión con tu POS Existente
                </h2>

                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Nombre del Sistema POS
                  </label>
                  <input
                    type="text"
                    value={posName}
                    onChange={(e) => setPosName(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Webhook URL de tu POS (recibe pedidos aceptados)
                  </label>
                  <input
                    type="text"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#5C5852] mb-1">
                      Teléfono SINPE Móvil del Local
                    </label>
                    <input
                      type="text"
                      value={sinpePhone}
                      onChange={(e) => setSinpePhone(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5C5852] mb-1">
                      Titular Cuenta SINPE
                    </label>
                    <input
                      type="text"
                      value={sinpeAccount}
                      onChange={(e) => setSinpeAccount(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="rounded-lg bg-[#171614] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#D94E28] transition-colors"
                >
                  Guardar Vínculo POS
                </button>
              </form>

              <form
                onSubmit={handlePushPosMenu}
                className="rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4"
              >
                <h3 className="font-display text-base font-bold flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-[#15803D]" />
                  Sincronizar Producto vía API (POST /api/pos/sync-menu)
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={newSku}
                    onChange={(e) => setNewSku(e.target.value)}
                    placeholder="SKU POS"
                    className="rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-xs"
                  />
                  <input
                    type="number"
                    value={newPrice}
                    onChange={(e) => setNewPrice(e.target.value)}
                    placeholder="Precio CRC"
                    className="rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Nombre del producto en tu POS"
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm"
                />
                <select
                  value={newCategoryId}
                  onChange={(e) => setNewCategoryId(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-sm"
                >
                  {sortedCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-lg bg-[#15803D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#166534]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Inyectar al Menú Online en Vivo
                </button>
              </form>
            </div>

            <div className="lg:col-span-6 rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
              <h3 className="font-display text-lg font-bold">
                Bitácora de Sincronización POS ({data.posSyncLogs.length})
              </h3>
              <p className="text-xs text-[#5C5852]">
                Tu POS también puede consultar ventas en{' '}
                <code className="font-mono bg-[#EFECE6] px-1.5 py-0.5 rounded">
                  GET /api/pos/orders
                </code>
                .
              </p>
              <div className="divide-y divide-[#F0EDE7] max-h-[420px] overflow-y-auto">
                {data.posSyncLogs.map((log) => (
                  <div key={log.id} className="py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-[#171614]">{log.event}</span>
                      <span className="flex items-center gap-1 font-semibold text-[#15803D]">
                        <Check className="h-3 w-3" /> {log.status}
                      </span>
                    </div>
                    <p className="text-[#5C5852]">{log.payloadSummary}</p>
                    <p className="font-mono text-[10px] text-[#8C877E]">
                      {new Date(log.createdAt).toLocaleString('es-CR')} · {log.endpoint}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB: EXPRESS AUTOMATIC DISTANCE PRICING & COVERAGE BARRIER */}
        {activeTab === 'express' && (
          <div className="space-y-8">
            {/* ZONES CONFIGURATOR SECTION */}
            <div className="rounded-xl border border-[#E5E2DC] bg-white p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="font-display text-xl font-bold flex items-center gap-2">
                    <Store className="h-5 w-5 text-[#D94E28]" />
                    Gestor de Zonas de Entrega (Zonas con Precio Fijo por Zona)
                  </h2>
                  <p className="text-xs text-[#5C5852]">
                    Define las áreas geográficas (con su radio de cobertura y tarifa exacta en colones).
                    Cuando el cliente pida desde una de estas zonas, la app cargará automáticamente su tarifa fija.
                    Si cae fuera de ellas, la app usa el algoritmo de proximidad y kilometraje como respaldo.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAddZone}
                    className="flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#166534]"
                  >
                    <Plus className="h-4 w-4" />
                    Nueva Zona
                  </button>
                  <button
                    type="button"
                    disabled={savingZones}
                    onClick={handleSaveZones}
                    className="rounded-lg bg-[#171614] px-4 py-2 text-xs font-bold text-white hover:bg-[#D94E28] disabled:opacity-50"
                  >
                    {savingZones ? 'Guardando...' : 'Guardar Zonas'}
                  </button>
                </div>
              </div>

              {/* Interactive Map Preview of Delivery Zones (Circles & Polygons) */}
              <div className="rounded-xl border border-[#E5E2DC] overflow-hidden shadow-sm">
                <div className="bg-[#F8F7F4] px-4 py-2.5 border-b border-[#E5E2DC] flex items-center justify-between">
                  <span className="text-xs font-bold text-[#171614] flex items-center gap-1.5">
                    <MapPin className="h-4 w-4 text-[#D94E28]" />
                    Vista Real en Google Maps de las Zonas de Entrega
                  </span>
                  <span className="text-[11px] font-mono text-[#6B665F]">
                    {zonesForm.length} zonas configuradas (Círculos y Polígonos libres)
                  </span>
                </div>
                <InteractiveMap
                  restaurantCoords={data.restaurantCoords}
                  deliveryZones={zonesForm}
                  heightClass="h-96"
                  interactiveMode={editingZoneId ? 'edit_zone' : 'readonly'}
                  selectedEditingZone={zonesForm.find((z) => z.id === editingZoneId)}
                  customerLabel={
                    editingZoneId
                      ? `Editando zona: ${zonesForm.find((z) => z.id === editingZoneId)?.name || ''} (Arrastra vértices o haz clic para añadir)`
                      : 'Centro de Cervantes'
                  }
                  onPickCoords={(coords) => {
                    if (!editingZoneId) return;
                    setZonesForm((prev) =>
                      prev.map((item) => {
                        if (item.id !== editingZoneId) return item;
                        if (item.shapeType === 'polygon') {
                          return {
                            ...item,
                            polygonPoints: [...(item.polygonPoints || []), coords],
                          };
                        } else {
                          return {
                            ...item,
                            center: coords,
                          };
                        }
                      })
                    );
                    onNotify('Nuevo vértice añadido al polígono.', 'success');
                  }}
                  onUpdatePolygonPoint={(pIdx, coords) => {
                    if (!editingZoneId) return;
                    setZonesForm((prev) =>
                      prev.map((item) => {
                        if (item.id !== editingZoneId) return item;
                        const pts = [...(item.polygonPoints || [])];
                        pts[pIdx] = coords;
                        return { ...item, polygonPoints: pts };
                      })
                    );
                    onNotify(`Vértice P${pIdx + 1} reposicionado.`, 'success');
                  }}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {zonesForm.map((z, idx) => {
                  const shape = z.shapeType || 'circle';
                  return (
                    <div
                      key={z.id}
                      className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-4 space-y-3 relative group shadow-sm"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-1">
                          <input
                            type="color"
                            value={z.color || '#3B82F6'}
                            onChange={(e) => {
                              const val = e.target.value;
                              setZonesForm((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, color: val } : item))
                              );
                            }}
                            className="h-7 w-7 rounded border border-[#E5E2DC] cursor-pointer bg-transparent"
                            title="Color de zona en mapa"
                          />
                          <input
                            type="text"
                            value={z.name}
                            onChange={(e) => {
                              const val = e.target.value;
                              setZonesForm((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, name: val } : item))
                              );
                            }}
                            className="w-full rounded-lg border border-[#E5E2DC] bg-white px-2.5 py-1.5 text-xs font-bold text-[#171614]"
                            placeholder="Nombre de zona"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveZone(z.id)}
                          className="rounded p-1 text-[#B91C1C] hover:bg-[#FEF2F2] shrink-0"
                          title="Eliminar zona"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      {/* Shape Type Selector: Círculo vs Dar forma (Polígono) */}
                      <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#EFECE6] p-1">
                        <button
                          type="button"
                          onClick={() =>
                            setZonesForm((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, shapeType: 'circle' } : item))
                            )
                          }
                          className={`rounded-md py-1 text-xs font-semibold transition-colors ${
                            shape === 'circle' ? 'bg-white text-[#171614] shadow-xs' : 'text-[#5C5852]'
                          }`}
                        >
                          Círculo
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setZonesForm((prev) =>
                              prev.map((item, i) => {
                                if (i !== idx) return item;
                                const defaultPoints = item.polygonPoints?.length ? item.polygonPoints : [
                                  { lat: item.center.lat + 0.004, lng: item.center.lng - 0.004 },
                                  { lat: item.center.lat + 0.004, lng: item.center.lng + 0.004 },
                                  { lat: item.center.lat - 0.004, lng: item.center.lng + 0.004 },
                                  { lat: item.center.lat - 0.004, lng: item.center.lng - 0.004 },
                                ];
                                return { ...item, shapeType: 'polygon', polygonPoints: defaultPoints };
                              })
                            )
                          }
                          className={`rounded-md py-1 text-xs font-semibold transition-colors ${
                            shape === 'polygon' ? 'bg-white text-[#171614] shadow-xs' : 'text-[#5C5852]'
                          }`}
                        >
                          Dar forma
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <label className="block text-[10px] font-semibold text-[#5C5852]">Tarifa (₡)</label>
                          <input
                            type="number"
                            step={50}
                            min={0}
                            value={z.fee}
                            onChange={(e) => {
                              const val = Number(e.target.value) || 0;
                              setZonesForm((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, fee: val } : item))
                              );
                            }}
                            className="w-full rounded-lg border border-[#E5E2DC] bg-white px-2 py-1.5 font-mono text-xs font-bold text-[#D94E28]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-[#5C5852]">Mínimo pedido (₡)</label>
                          <input
                            type="number"
                            step={500}
                            min={0}
                            value={z.minOrderAmount || 0}
                            onChange={(e) => {
                              const val = Number(e.target.value) || 0;
                              setZonesForm((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, minOrderAmount: val } : item))
                              );
                            }}
                            className="w-full rounded-lg border border-[#E5E2DC] bg-white px-2 py-1.5 font-mono text-xs"
                            placeholder="0 = Sin mínimo"
                          />
                        </div>
                      </div>

                      {shape === 'circle' ? (
                        <div>
                          <div className="flex items-center justify-between">
                            <label className="block text-[10px] font-semibold text-[#5C5852]">Radio de Cobertura (km)</label>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  const newR = Math.max(0.2, Number((z.radiusKm - 0.2).toFixed(1)));
                                  setZonesForm((prev) =>
                                    prev.map((item, i) => (i === idx ? { ...item, radiusKm: newR } : item))
                                  );
                                }}
                                className="rounded bg-[#EFECE6] px-1.5 py-0.5 text-[10px] font-bold text-[#171614] hover:bg-[#D94E28] hover:text-white"
                                title="Reducir radio (-0.2 km)"
                              >
                                -
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const newR = Math.min(10, Number((z.radiusKm + 0.2).toFixed(1)));
                                  setZonesForm((prev) =>
                                    prev.map((item, i) => (i === idx ? { ...item, radiusKm: newR } : item))
                                  );
                                }}
                                className="rounded bg-[#EFECE6] px-1.5 py-0.5 text-[10px] font-bold text-[#171614] hover:bg-[#D94E28] hover:text-white"
                                title="Aumentar radio (+0.2 km)"
                              >
                                +
                              </button>
                            </div>
                          </div>
                          <input
                            type="number"
                            step={0.1}
                            min={0.2}
                            max={10}
                            value={z.radiusKm}
                            onChange={(e) => {
                              const val = Number(e.target.value) || 1.0;
                              setZonesForm((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, radiusKm: val } : item))
                              );
                            }}
                            className="w-full rounded-lg border border-[#E5E2DC] bg-white px-2.5 py-1.5 font-mono text-xs"
                          />
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-[#5C5852]">
                              Vértices polígono: {(z.polygonPoints || []).length} puntos
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setZonesForm((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? {
                                            ...item,
                                            polygonPoints: [],
                                          }
                                        : item
                                    )
                                  );
                                  onNotify('Vértices limpiados. Haz clic en el mapa para redibujar la zona.', 'info');
                                }}
                                className="rounded bg-[#FEF2F2] text-[#B91C1C] px-2 py-0.5 text-[10px] font-semibold hover:bg-[#FCA5A5]"
                                title="Limpiar vértices para redibujar en otra posición"
                              >
                                Limpiar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const lat = z.center.lat + (Math.random() - 0.5) * 0.005;
                                  const lng = z.center.lng + (Math.random() - 0.5) * 0.005;
                                  setZonesForm((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? {
                                            ...item,
                                            polygonPoints: [...(item.polygonPoints || []), { lat, lng }],
                                          }
                                        : item
                                    )
                                  );
                                }}
                                className="rounded bg-[#171614] px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-[#D94E28]"
                              >
                                + Punto
                              </button>
                            </div>
                          </div>
                          <div className="max-h-24 overflow-y-auto space-y-1 bg-white p-2 rounded border border-[#E5E2DC] text-[10px] font-mono">
                            {(z.polygonPoints || []).map((pt, pIdx) => (
                              <div key={pIdx} className="flex items-center justify-between">
                                <span>
                                  {pIdx + 1}. {pt.lat.toFixed(4)}, {pt.lng.toFixed(4)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setZonesForm((prev) =>
                                      prev.map((item, i) =>
                                        i === idx
                                          ? {
                                              ...item,
                                              polygonPoints: (item.polygonPoints || []).filter(
                                                (_, pi) => pi !== pIdx
                                              ),
                                            }
                                          : item
                                      )
                                    )
                                  }
                                  className="text-[#B91C1C] hover:underline"
                                >
                                  Quitar
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="text-[10px] text-[#6B665F] font-mono">
                        Centro: {z.center.lat.toFixed(4)}, {z.center.lng.toFixed(4)}
                      </div>

                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            if (editingZoneId === z.id) {
                              setEditingZoneId(null);
                              onNotify('Edición de zona en mapa finalizada.', 'info');
                            } else {
                              setEditingZoneId(z.id);
                              onNotify(`Modo edición activo en mapa para: "${z.name}". Toca el mapa para añadir vértices.`, 'success');
                            }
                          }}
                          className={`w-full rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                            editingZoneId === z.id
                              ? 'bg-[#D94E28] text-white hover:bg-[#BF3F1D]'
                              : 'bg-[#171614] text-white hover:bg-[#D94E28]'
                          }`}
                        >
                          {editingZoneId === z.id ? '✓ Terminando edición en mapa' : '🎯 Editar zona en mapa (Forma continua)'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* ALGORITHM & SIMULATOR SECTION */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={handleSaveDeliveryPricing}
                className="lg:col-span-6 rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-5"
              >
                <div className="space-y-1">
                  <h2 className="font-display text-lg font-bold flex items-center gap-2">
                    <Bike className="h-5 w-5 text-[#D94E28]" />
                    Algoritmo Híbrido de Respaldo (Fuera de Zona)
                  </h2>
                  <p className="text-xs text-[#5C5852]">
                    Si un cliente se encuentra fuera de las zonas poligonales delimitadas arriba,
                    el sistema aplica automáticamente este algoritmo por distancia real para calcular el costo.
                  </p>
                </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#171614] mb-1">
                    Tarifa ruta más corta (₡)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={50}
                    value={pricingForm.baseFee}
                    onChange={(e) =>
                      setPricingForm((p) => ({ ...p, baseFee: Number(e.target.value) || 0 }))
                    }
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171614] mb-1">
                    Distancia incluida en tarifa base (km)
                  </label>
                  <input
                    type="number"
                    min={0.5}
                    max={5}
                    step={0.1}
                    value={pricingForm.baseDistanceKm}
                    onChange={(e) =>
                      setPricingForm((p) => ({
                        ...p,
                        baseDistanceKm: Number(e.target.value) || 0.5,
                      }))
                    }
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171614] mb-1">
                    Tarifa referencia más lejana (₡)
                  </label>
                  <input
                    type="number"
                    min={500}
                    step={50}
                    value={pricingForm.referenceMaxFee}
                    onChange={(e) =>
                      setPricingForm((p) => ({
                        ...p,
                        referenceMaxFee: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171614] mb-1">
                    Distancia referencia lejana (km carretera)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    step={0.01}
                    value={pricingForm.referenceMaxDistanceKm}
                    onChange={(e) =>
                      setPricingForm((p) => ({
                        ...p,
                        referenceMaxDistanceKm: Number(e.target.value) || 2,
                      }))
                    }
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-sm"
                  />
                  <p className="text-[11px] text-[#6B665F] mt-1">
                    Ref. Cervantes → Birrisito: 8.31 km reales por carretera
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#D94E28] mb-1">
                    Barrera máxima de cobertura Express (km)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    step={0.1}
                    value={pricingForm.maxCoverageKm}
                    onChange={(e) =>
                      setPricingForm((p) => ({
                        ...p,
                        maxCoverageKm: Number(e.target.value) || 1,
                      }))
                    }
                    className="w-full rounded-lg border border-[#F9C6B8] bg-[#FFF5F2] px-3 py-2 font-mono text-sm font-bold text-[#171614]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171614] mb-1">
                    Redondeo automático (₡)
                  </label>
                  <select
                    value={pricingForm.roundingStep}
                    onChange={(e) =>
                      setPricingForm((p) => ({ ...p, roundingStep: Number(e.target.value) || 50 }))
                    }
                    className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 font-mono text-sm"
                  >
                    <option value={50}>Múltiplos de ₡50</option>
                    <option value={100}>Múltiplos de ₡100</option>
                    <option value={25}>Múltiplos de ₡25</option>
                  </select>
                </div>
              </div>

              <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#5C5852]">Tarifa calculada por km adicional:</span>
                  <span className="font-mono font-bold text-[#171614] tabular-nums">
                    {formatCurrency(Math.round(previewExtraKmRate))} / km
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-2 border-t border-[#E5E2DC] text-center tabular-nums">
                  {[1.5, 2.0, 3.5, 5.0, 6.5, 8.31].map((km) => (
                    <div key={km} className="rounded-lg bg-white border border-[#E5E2DC] py-1.5 px-1">
                      <p className="text-[10px] text-[#6B665F]">{km} km</p>
                      <p className="font-mono text-xs font-bold text-[#171614]">
                        {formatCurrency(calculateDeliveryFee(km, 'express', pricingForm))}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={savingPricing}
                className="w-full rounded-xl bg-[#171614] py-3 text-xs font-bold text-white hover:bg-[#D94E28] disabled:opacity-50 transition-colors"
              >
                {savingPricing ? 'Guardando...' : 'Guardar Tarifa Express y Barrera de Cobertura'}
              </button>
            </form>

            {/* Real-time Google Maps Route Simulator */}
            <div className="lg:col-span-6 rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
              <div className="space-y-1">
                <h3 className="font-display text-lg font-bold flex items-center gap-2">
                  <MapPin className="h-5 w-5 text-[#15803D]" />
                  Simulador de Ruta Real (Google Maps)
                </h3>
                <p className="text-xs text-[#5C5852]">
                  Escribe cualquier escuela, barrio o comercio para comprobar cuántos kilómetros reales
                  recorre el motorizado desde Cervantes y cuánto cobrará automáticamente la app.
                </p>
              </div>

              <form onSubmit={handleSimulateRoute} className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-[#8C877E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={simQuery}
                    onChange={(e) => setSimQuery(e.target.value)}
                    placeholder="Ej: Escuela de Santiago, Birrisito, Juan Viñas..."
                    className="w-full rounded-lg border border-[#E5E2DC] pl-9 pr-3 py-2.5 text-sm focus:border-[#D94E28] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={simLoading}
                  className="rounded-lg bg-[#D94E28] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#BF3F1D] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {simLoading ? 'Calculando...' : 'Cotizar ruta'}
                </button>
              </form>

              <div className="flex flex-wrap gap-1.5">
                {[
                  'Escuela Miguel Picado Barquero, Santiago, Paraíso',
                  'Super Pino Birrisito, Paraíso',
                  'Parque de Cervantes, Cartago',
                  'Pacayas, Alvarado, Cartago',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setSimQuery(preset)}
                    className="rounded-md border border-[#E5E2DC] bg-[#F8F7F4] px-2.5 py-1 text-[11px] font-medium text-[#5C5852] hover:border-[#D94E28] hover:text-[#171614]"
                  >
                    {preset.split(',')[0]}
                  </button>
                ))}
              </div>

              {simResult && (
                <div
                  className={`rounded-xl border p-4 space-y-3 ${
                    simResult.quote.withinCoverage
                      ? 'border-[#BBF7D0] bg-[#F0FDF4]'
                      : 'border-[#FCA5A5] bg-[#FEF2F2]'
                  }`}
                >
                  <div>
                    <p className="text-sm font-bold text-[#171614]">{simResult.placeName}</p>
                    <p className="text-xs text-[#5C5852]">{simResult.address}</p>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-white border border-[#E5E2DC] p-2.5">
                      <p className="text-[11px] text-[#6B665F]">Carretera real</p>
                      <p className="font-mono text-base font-bold text-[#171614] tabular-nums">
                        {simResult.quote.distanceKm} km
                      </p>
                    </div>
                    <div className="rounded-lg bg-white border border-[#E5E2DC] p-2.5">
                      <p className="text-[11px] text-[#6B665F]">Tiempo moto</p>
                      <p className="font-mono text-base font-bold text-[#171614] tabular-nums">
                        ~{simResult.quote.durationMinutes} min
                      </p>
                    </div>
                    <div className="rounded-lg bg-white border border-[#E5E2DC] p-2.5">
                      <p className="text-[11px] text-[#6B665F]">Costo Express</p>
                      <p className="font-mono text-base font-extrabold text-[#D94E28] tabular-nums">
                        {formatCurrency(
                          calculateDeliveryFee(simResult.quote.distanceKm, 'express', pricingForm)
                        )}
                      </p>
                    </div>
                  </div>
                  <p
                    className={`text-xs font-semibold ${
                      simResult.quote.distanceKm <= pricingForm.maxCoverageKm
                        ? 'text-[#15803D]'
                        : 'text-[#B91C1C]'
                    }`}
                  >
                    {simResult.quote.distanceKm <= pricingForm.maxCoverageKm
                      ? 'Dentro de cobertura Express (límite actual: ' + pricingForm.maxCoverageKm + ' km por carretera)'
                      : 'Fuera de cobertura Express: supera la barrera de ' + pricingForm.maxCoverageKm + ' km (solo Retiro en el local)'}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

        {/* TAB: OPERATING SCHEDULE & HOLIDAYS */}
        {activeTab === 'schedule' && (
          <form
            onSubmit={handleSaveSchedule}
            className="max-w-4xl mx-auto rounded-xl border border-[#E5E2DC] bg-white p-6 sm:p-8 space-y-6"
          >
            <div className="space-y-1">
              <h2 className="font-display text-xl font-bold flex items-center gap-2">
                <Clock className="h-5 w-5 text-[#D94E28]" />
                Programación de Horarios de Atención (Retiro y Express) y Días Festivos
              </h2>
              <p className="text-xs text-[#5C5852]">
                Configura horarios independientes para <strong>Express a domicilio</strong> y{' '}
                <strong>Retiro en el local</strong> cada día de la semana. Cuando una modalidad o el
                local estén fuera de horario, la tienda bloqueará automáticamente esa opción y avisará al cliente.
              </p>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#171614]">
                  Horario Semanal por Modalidad (Express vs Retiro en local)
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setScheduleForm((prev) => {
                      const nextWeekly = { ...prev.weekly };
                      for (const key of Object.keys(nextWeekly)) {
                        const d = nextWeekly[key];
                        nextWeekly[key] = {
                          ...d,
                          pickupOpenTime: d.openTime,
                          pickupCloseTime: d.closeTime,
                        };
                      }
                      return { ...prev, weekly: nextWeekly };
                    });
                    onNotify('Se copió el horario de Express al horario de Retiro en todos los días.', 'info');
                  }}
                  className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-3 py-1.5 text-[11px] font-semibold text-[#171614] hover:bg-[#EFECE6]"
                >
                  Igualar Retiro con Express
                </button>
              </div>
              <div className="divide-y divide-[#E5E2DC] rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] overflow-hidden">
                {[
                  { key: '1', label: 'Lunes' },
                  { key: '2', label: 'Martes' },
                  { key: '3', label: 'Miércoles' },
                  { key: '4', label: 'Jueves' },
                  { key: '5', label: 'Viernes' },
                  { key: '6', label: 'Sábado' },
                  { key: '0', label: 'Domingo' },
                ].map(({ key, label }) => {
                  const day = scheduleForm.weekly[key] || {
                    enabled: true,
                    openTime: '10:00',
                    closeTime: '21:00',
                    expressEnabled: true,
                    pickupEnabled: true,
                    pickupOpenTime: '10:00',
                    pickupCloseTime: '21:00',
                  };
                  const pickupOpen = day.pickupOpenTime || day.openTime;
                  const pickupClose = day.pickupCloseTime || day.closeTime;
                  return (
                    <div key={key} className="p-3.5 sm:p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={day.enabled}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setScheduleForm((prev) => ({
                                ...prev,
                                weekly: {
                                  ...prev.weekly,
                                  [key]: { ...day, enabled: checked },
                                },
                              }));
                            }}
                            className="h-4 w-4 rounded accent-[#D94E28]"
                          />
                          <span className="text-sm font-bold text-[#171614]">{label}</span>
                          {!day.enabled && (
                            <span className="rounded bg-[#FEF2F2] px-2 py-0.5 text-[10px] font-bold text-[#B91C1C]">
                              Cerrado todo el día
                            </span>
                          )}
                        </label>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pl-0 sm:pl-6">
                        {/* Horario Express */}
                        <div className="rounded-lg border border-[#E5E2DC] bg-white px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <label className="flex items-center gap-1.5 cursor-pointer min-w-[115px]">
                            <input
                              type="checkbox"
                              checked={day.expressEnabled}
                              disabled={!day.enabled}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setScheduleForm((prev) => ({
                                  ...prev,
                                  weekly: {
                                    ...prev.weekly,
                                    [key]: { ...day, expressEnabled: checked },
                                  },
                                }));
                              }}
                              className="h-3.5 w-3.5 rounded accent-[#D94E28] disabled:opacity-40"
                            />
                            <Bike className="h-3.5 w-3.5 text-[#D94E28]" />
                            <span className="font-bold text-[#171614]">Express</span>
                          </label>

                          <div className="flex flex-wrap items-center gap-2">
                            <div className="flex items-center gap-1">
                              <span className="text-[#6B665F]">Abre:</span>
                              <input
                                type="time"
                                value={day.openTime}
                                disabled={!day.enabled || !day.expressEnabled}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setScheduleForm((prev) => ({
                                    ...prev,
                                    weekly: {
                                      ...prev.weekly,
                                      [key]: {
                                        ...day,
                                        openTime: val,
                                        pickupOpenTime: pickupOpen,
                                        pickupCloseTime: pickupClose,
                                      },
                                    },
                                  }));
                                }}
                                className="rounded border border-[#E5E2DC] bg-white px-2 py-1 font-mono disabled:opacity-40"
                              />
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="text-[#6B665F]">Cierra:</span>
                              <input
                                type="time"
                                value={day.closeTime}
                                disabled={!day.enabled || !day.expressEnabled}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setScheduleForm((prev) => ({
                                    ...prev,
                                    weekly: {
                                      ...prev.weekly,
                                      [key]: {
                                        ...day,
                                        closeTime: val,
                                        pickupOpenTime: pickupOpen,
                                        pickupCloseTime: pickupClose,
                                      },
                                    },
                                  }));
                                }}
                                className="rounded border border-[#E5E2DC] bg-white px-2 py-1 font-mono disabled:opacity-40"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Horario Retiro en local */}
                        <div className="rounded-lg border border-[#E5E2DC] bg-white px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <label className="flex items-center gap-1.5 cursor-pointer min-w-[115px]">
                            <input
                              type="checkbox"
                              checked={day.pickupEnabled}
                              disabled={!day.enabled}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setScheduleForm((prev) => ({
                                  ...prev,
                                  weekly: {
                                    ...prev.weekly,
                                    [key]: { ...day, pickupEnabled: checked },
                                  },
                                }));
                              }}
                              className="h-3.5 w-3.5 rounded accent-[#15803D] disabled:opacity-40"
                            />
                            <Store className="h-3.5 w-3.5 text-[#15803D]" />
                            <span className="font-bold text-[#171614]">Retiro local</span>
                          </label>

                          <div className="flex flex-wrap items-center gap-2">
                            <div className="flex items-center gap-1">
                              <span className="text-[#6B665F]">Abre:</span>
                              <input
                                type="time"
                                value={pickupOpen}
                                disabled={!day.enabled || !day.pickupEnabled}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setScheduleForm((prev) => ({
                                    ...prev,
                                    weekly: {
                                      ...prev.weekly,
                                      [key]: { ...day, pickupOpenTime: val },
                                    },
                                  }));
                                }}
                                className="rounded border border-[#E5E2DC] bg-white px-2 py-1 font-mono disabled:opacity-40"
                              />
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="text-[#6B665F]">Cierra:</span>
                              <input
                                type="time"
                                value={pickupClose}
                                disabled={!day.enabled || !day.pickupEnabled}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setScheduleForm((prev) => ({
                                    ...prev,
                                    weekly: {
                                      ...prev.weekly,
                                      [key]: { ...day, pickupCloseTime: val },
                                    },
                                  }));
                                }}
                                className="rounded border border-[#E5E2DC] bg-white px-2 py-1 font-mono disabled:opacity-40"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-bold text-[#171614] flex items-center gap-2">
                <Calendar className="h-4 w-4 text-[#15803D]" />
                Días Festivos o Cierres Especiales (Navidad, Año Nuevo, etc.)
              </h3>
              <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-4">
                <div className="flex-1 min-w-[160px]">
                  <label className="block text-[11px] font-semibold text-[#5C5852] mb-1">
                    Fecha (YYYY-MM-DD)
                  </label>
                  <input
                    type="date"
                    value={newHolidayDate}
                    onChange={(e) => setNewHolidayDate(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div className="flex-2 min-w-[200px]">
                  <label className="block text-[11px] font-semibold text-[#5C5852] mb-1">
                    Nombre del Festivo
                  </label>
                  <input
                    type="text"
                    value={newHolidayName}
                    onChange={(e) => setNewHolidayName(e.target.value)}
                    placeholder="Ej. Feriado 15 de Septiembre"
                    className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddHoliday}
                  className="flex items-center gap-1.5 rounded-lg bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Agregar Feriado
                </button>
              </div>

              {scheduleForm.holidays.length > 0 && (
                <div className="divide-y divide-[#E5E2DC] rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
                  {scheduleForm.holidays.map((h) => (
                    <div key={h.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <p className="font-bold text-[#171614]">{h.name}</p>
                        <p className="font-mono text-[#6B665F]">{h.date} · Cerrado todo el día</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveHoliday(h.id)}
                        className="rounded p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[#171614]">
                Mensaje personalizado cuando esté cerrado
              </label>
              <textarea
                rows={2}
                value={scheduleForm.specialMessageClosed || ''}
                onChange={(e) =>
                  setScheduleForm((prev) => ({
                    ...prev,
                    specialMessageClosed: e.target.value,
                  }))
                }
                className="w-full rounded-xl border border-[#E5E2DC] px-3 py-2 text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={savingSchedule}
              className="w-full rounded-xl bg-[#171614] py-3.5 text-sm font-bold text-white hover:bg-[#D94E28] disabled:opacity-50 transition-colors"
            >
              {savingSchedule ? 'Guardando...' : 'Guardar Horarios y Feriados en Vivo'}
            </button>
          </form>
        )}

        {/* TAB 3: PROMOTIONS BROADCASTER & RULES */}
        {activeTab === 'promociones' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={handleSendPromo}
              className="lg:col-span-5 rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4"
            >
              <h2 className="font-display text-lg font-bold flex items-center gap-2">
                <Megaphone className="h-5 w-5 text-[#D94E28]" />
                Crear Promoción con Beneficio Real
              </h2>
              <p className="text-xs text-[#5C5852]">
                Configura descuentos en colones, porcentajes o un producto gratis del menú al
                superar un monto mínimo. Se refleja en el carrito y se valida en el servidor.
              </p>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[#171614]">
                  Tipo de beneficio
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'fixed_amount', label: 'Descuento en ₡', icon: Tag },
                    { id: 'percent', label: 'Porcentaje %', icon: Percent },
                    { id: 'free_item', label: 'Producto gratis', icon: Gift },
                    { id: 'announcement', label: 'Solo aviso', icon: Megaphone },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const active = promoBenefitType === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPromoBenefitType(opt.id as PromoBenefitType)}
                        className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                          active
                            ? 'border-[#D94E28] bg-[#FFF5F2] text-[#D94E28]'
                            : 'border-[#E5E2DC] bg-[#F8F7F4] text-[#5C5852] hover:bg-[#EFECE6]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <input
                  required
                  type="text"
                  value={promoTitle}
                  onChange={(e) => setPromoTitle(e.target.value)}
                  placeholder="Título (ej. Coca Cola GRATIS o ₡1.000 menos)"
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm"
                />
                <textarea
                  required
                  rows={2}
                  value={promoMsg}
                  onChange={(e) => setPromoMsg(e.target.value)}
                  placeholder="Mensaje visible para el cliente..."
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm"
                />
              </div>

              {promoBenefitType === 'fixed_amount' && (
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#5C5852] mb-1">
                      Descuento fijo (₡) *
                    </label>
                    <input
                      required
                      type="number"
                      min={100}
                      step={50}
                      value={promoDiscountAmount}
                      onChange={(e) => setPromoDiscountAmount(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-1.5 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#5C5852] mb-1">
                      Compra mínima (₡)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={promoMinPurchase}
                      onChange={(e) => setPromoMinPurchase(e.target.value)}
                      placeholder="0 = sin mínimo"
                      className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-1.5 font-mono text-sm"
                    />
                  </div>
                </div>
              )}

              {promoBenefitType === 'percent' && (
                <div className="grid grid-cols-3 gap-2.5 rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#5C5852] mb-1">
                      Porcentaje % *
                    </label>
                    <input
                      required
                      type="number"
                      min={1}
                      max={100}
                      value={promoDiscountPercent}
                      onChange={(e) => setPromoDiscountPercent(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E2DC] bg-white px-2.5 py-1.5 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#5C5852] mb-1">
                      Compra mín. (₡)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={promoMinPurchase}
                      onChange={(e) => setPromoMinPurchase(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E2DC] bg-white px-2.5 py-1.5 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#5C5852] mb-1">
                      Tope máx. (₡)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={promoMaxDiscount}
                      onChange={(e) => setPromoMaxDiscount(e.target.value)}
                      placeholder="Opcional"
                      className="w-full rounded-lg border border-[#E5E2DC] bg-white px-2.5 py-1.5 font-mono text-sm"
                    />
                  </div>
                </div>
              )}

              {promoBenefitType === 'free_item' && (
                <div className="space-y-3 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#15803D] mb-1">
                      Producto gratis del menú *
                    </label>
                    <select
                      required
                      value={promoFreeMenuItemId}
                      onChange={(e) => setPromoFreeMenuItemId(e.target.value)}
                      className="w-full rounded-lg border border-[#BBF7D0] bg-white px-3 py-2 text-xs font-medium text-[#171614]"
                    >
                      {data.menu
                        .filter((m) => m.active)
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} ({formatCurrency(item.price)}){' '}
                            {!item.available ? '· AGOTADO' : ''}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#15803D] mb-1">
                      Al comprar un mínimo de (₡)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={promoMinPurchase}
                      onChange={(e) => setPromoMinPurchase(e.target.value)}
                      placeholder="Ej. 10000"
                      className="w-full rounded-lg border border-[#BBF7D0] bg-white px-3 py-1.5 font-mono text-sm"
                    />
                  </div>
                </div>
              )}

              {promoBenefitType !== 'announcement' && (
                <div className="space-y-2.5 rounded-lg border border-[#E5E2DC] p-3">
                  <label className="flex items-start gap-2.5 cursor-pointer text-xs">
                    <input
                      type="checkbox"
                      checked={promoAutoApply}
                      onChange={(e) => setPromoAutoApply(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#D94E28]"
                    />
                    <span>
                      <strong className="text-[#171614] block">
                        Aplicar automáticamente en el carrito
                      </strong>
                      <span className="text-[#5C5852]">
                        Si lo desmarcas, el cliente deberá escribir el código de cupón para
                        activarla.
                      </span>
                    </span>
                  </label>
                  <input
                    type="text"
                    required={!promoAutoApply}
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                    placeholder={
                      promoAutoApply
                        ? 'Código de cupón opcional (ej. SABOR10)'
                        : 'Código de cupón obligatorio (ej. POLLO1000) *'
                    }
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-sm uppercase"
                  />
                </div>
              )}

              {promoBenefitType === 'announcement' && (
                <input
                  type="text"
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                  placeholder="Código informativo opcional"
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-sm uppercase"
                />
              )}

              <button
                type="submit"
                className="w-full rounded-lg bg-[#D94E28] py-2.5 text-xs font-semibold text-white hover:bg-[#BF3F1D]"
              >
                Publicar Promoción en Vivo
              </button>
            </form>

            <div className="lg:col-span-7 rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
              <h3 className="font-display text-lg font-bold">
                Campañas y Reglas Activas ({data.promotions.length})
              </h3>
              <div className="divide-y divide-[#F0EDE7]">
                {data.promotions.map((p) => {
                  const isActive = p.active !== false;
                  const summary = formatPromoBenefitSummary(p, data.menu);
                  return (
                    <div key={p.id} className="py-3.5 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-sm text-[#171614]">
                              {p.title}
                            </span>
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                                isActive
                                  ? 'bg-[#DCFCE7] text-[#15803D]'
                                  : 'bg-[#F3F4F6] text-[#6B7280]'
                              }`}
                            >
                              {isActive ? 'Activa' : 'Pausada'}
                            </span>
                            {p.benefitType && p.benefitType !== 'announcement' && (
                              <span className="rounded bg-[#FFF5F2] px-2 py-0.5 text-[10px] font-semibold text-[#D94E28]">
                                {p.autoApply ? 'Automática' : 'Requiere cupón'}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-semibold text-[#15803D]">{summary}</p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={promoBusyId === p.id}
                            onClick={() => handleTogglePromoActive(p)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E2DC] px-2.5 py-1 text-[11px] font-semibold text-[#171614] hover:bg-[#F8F7F4]"
                          >
                            {isActive ? (
                              <>
                                <Pause className="h-3 w-3" />
                                Pausar
                              </>
                            ) : (
                              <>
                                <Play className="h-3 w-3 text-[#15803D]" />
                                Activar
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={promoBusyId === p.id}
                            onClick={() => handleDeletePromo(p.id)}
                            title="Eliminar promoción"
                            className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] p-1.5 text-[#B91C1C] hover:bg-[#FEE2E2]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <p className="text-xs text-[#5C5852]">{p.message}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B665F]">
                        {p.promoCode ? (
                          <span className="font-mono font-semibold text-[#D94E28]">
                            Código: {p.promoCode}
                          </span>
                        ) : (
                          <span>Sin código necesario</span>
                        )}
                        <span className="tabular-nums">
                          {new Date(p.sentAt).toLocaleString('es-CR')}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: LIVE SUPPORT DESK */}
        {activeTab === 'soporte' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 rounded-xl border border-[#E5E2DC] bg-white p-4 space-y-2">
              <h2 className="font-display text-base font-bold px-2 py-1">
                Pedidos con Chat de Soporte
              </h2>
              <div className="divide-y divide-[#F0EDE7]">
                {data.orders.map((ord) => (
                  <button
                    key={ord.id}
                    onClick={() => setSelectedOrderId(ord.id)}
                    className={`w-full text-left px-3 py-3 rounded-lg transition-colors ${
                      selectedSupportOrder?.id === ord.id ? 'bg-[#EFECE6]' : 'hover:bg-[#FAF9F6]'
                    }`}
                  >
                    <div className="flex justify-between text-xs font-semibold">
                      <span className="font-mono">{getOrderCode(ord)}</span>
                      <span className="tabular-nums">{formatCurrency(ord.total)}</span>
                    </div>
                    <p className="text-xs text-[#5C5852] truncate">{ord.customer.name}</p>
                    <p className="text-[11px] text-[#6B665F]">
                      {ord.supportMessages.length} mensajes
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-8 rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
              {selectedSupportOrder ? (
                <>
                  <div className="flex items-center justify-between border-b border-[#E5E2DC] pb-3">
                    <div>
                      <h3 className="font-display text-lg font-bold flex items-center gap-2">
                        <MessageSquare className="h-4 w-4 text-[#D94E28]" />
                        Chat {getOrderCode(selectedSupportOrder)} —{' '}
                        {selectedSupportOrder.customer.name}
                      </h3>
                      <p className="text-xs text-[#5C5852]">
                        Tel: {selectedSupportOrder.customer.phone}
                      </p>
                    </div>
                  </div>

                  <div className="h-72 overflow-y-auto rounded-lg bg-[#F8F7F4] border border-[#E5E2DC] p-4 space-y-3">
                    {selectedSupportOrder.supportMessages.length === 0 ? (
                      <p className="text-xs text-[#6B665F] text-center py-20">
                        Sin mensajes en este pedido todavía.
                      </p>
                    ) : (
                      selectedSupportOrder.supportMessages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${
                            msg.sender === 'soporte' ? 'items-end' : 'items-start'
                          }`}
                        >
                          <div
                            className={`max-w-[80%] rounded-lg px-3.5 py-2 text-xs ${
                              msg.sender === 'soporte'
                                ? 'bg-[#171614] text-white'
                                : 'bg-white border border-[#E5E2DC] text-[#171614]'
                            }`}
                          >
                            <p className="font-semibold text-[10px] opacity-75 mb-0.5">
                              {msg.authorName}
                            </p>
                            <p>{msg.text}</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <form onSubmit={handleSendSupportReply} className="flex gap-2">
                    <input
                      type="text"
                      value={supportReply}
                      onChange={(e) => setSupportReply(e.target.value)}
                      placeholder="Responder al cliente en tiempo real..."
                      className="flex-1 rounded-lg border border-[#E5E2DC] px-3.5 py-2 text-sm"
                    />
                    <button
                      type="submit"
                      className="flex items-center gap-1.5 rounded-lg bg-[#171614] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D94E28]"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Responder
                    </button>
                  </form>
                </>
              ) : (
                <p className="text-sm text-[#5C5852]">Selecciona un pedido para atender soporte.</p>
              )}
            </div>
          </div>
        )}

        {/* TAB: MOTORIZADOS (PERFILES DE REPARTIDORES EXPRESS) */}
        {activeTab === 'motorizados' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-[#E5E2DC] bg-white p-6">
              <div className="space-y-1">
                <h1 className="font-display text-2xl font-bold text-[#171614] flex items-center gap-2">
                  <Bike className="h-6 w-6 text-[#D94E28]" />
                  Perfiles de Motorizados Express
                </h1>
                <p className="text-xs sm:text-sm text-[#5C5852]">
                  Administra repartidores, controla la liquidación de la jornada ({formatBusinessDateLabel(todayDateKey)}) y consulta cierres anteriores. Las métricas diarias se reinician automáticamente cada día a las 00:00 h (Costa Rica).
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateDriverModal}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#D94E28] px-4 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-[#BF3F1D] transition-colors shrink-0"
              >
                <UserPlus className="h-4 w-4" />
                Nuevo Motorizado
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {data.drivers.map((drv) => {
                const activeCount = data.orders.filter(
                  (o) => o.driverId === drv.id && o.status === 'EN_CAMINO'
                ).length;
                const completedCount = data.orders.filter(
                  (o) => o.driverId === drv.id && o.status === 'ENTREGADO'
                ).length;
                const todayStats = driverTodayStatsMap.get(drv.id) || {
                  tripsCount: 0,
                  totalEarnings: 0,
                  cashToSettle: 0,
                  sinpeTotal: 0,
                  cardTotal: 0,
                };

                return (
                  <div
                    key={drv.id}
                    className="rounded-xl border border-[#E5E2DC] bg-white p-5 space-y-4 flex flex-col justify-between"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="font-display text-base font-bold text-[#171614] truncate">
                            {drv.name}
                          </h3>
                          <p className="text-xs text-[#5C5852]">
                            {drv.vehicle} · <span className="font-mono font-semibold text-[#171614]">{drv.plate}</span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleDriverOnline(drv)}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold shrink-0 transition-colors ${
                            drv.online
                              ? 'bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]'
                              : 'bg-[#F8F7F4] text-[#5C5852] border border-[#E5E2DC]'
                          }`}
                        >
                          {drv.online ? 'Conectado' : 'Fuera de línea'}
                        </button>
                      </div>

                      <div className="space-y-1.5 rounded-lg bg-[#FAF9F6] border border-[#EFECE6] p-3 text-xs">
                        <div className="flex items-center gap-2 text-[#171614]">
                          <Phone className="h-3.5 w-3.5 text-[#15803D] shrink-0" />
                          <span className="font-mono tabular-nums">{drv.phone}</span>
                        </div>
                        <div className="flex items-center gap-2 text-[#5C5852]">
                          <Mail className="h-3.5 w-3.5 text-[#D94E28] shrink-0" />
                          <span className="truncate">{drv.email}</span>
                        </div>
                        {drv.notes && (
                          <p className="text-[11px] text-[#6B665F] pt-1 border-t border-[#EFECE6]">
                            {drv.notes}
                          </p>
                        )}
                      </div>

                      <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between font-semibold text-[#92400E]">
                          <span>Jornada de Hoy ({formatBusinessDateLabel(todayDateKey)})</span>
                          <span className="tabular-nums">{todayStats.tripsCount} entregas</span>
                        </div>
                        <div className="flex items-center justify-between text-[#5C5852] tabular-nums">
                          <span>Ganancia del día:</span>
                          <strong className="text-[#15803D]">{formatCurrency(todayStats.totalEarnings)}</strong>
                        </div>
                        <div className="flex items-center justify-between text-[#5C5852] tabular-nums">
                          <span>Efectivo a liquidar:</span>
                          <strong className="text-[#D94E28]">{formatCurrency(todayStats.cashToSettle)}</strong>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs text-[#5C5852] tabular-nums">
                        <span className="inline-flex items-center gap-1 font-semibold text-[#B45309]">
                          <Star className="h-3.5 w-3.5 fill-[#F59E0B] text-[#F59E0B]" />
                          {drv.ratingAvg.toFixed(1)}
                        </span>
                        <span>En ruta: <strong className="text-[#171614]">{activeCount}</strong></span>
                        <span>Histórico: <strong className="text-[#171614]">{completedCount}</strong></span>
                      </div>
                    </div>

                    <div className="space-y-2 pt-3 border-t border-[#EFECE6]">
                      <button
                        type="button"
                        onClick={() => handleOpenCloseShiftModal(drv)}
                        disabled={activeCount > 0}
                        title={
                          activeCount > 0
                            ? 'Tiene entregas en camino sin finalizar'
                            : 'Cerrar y liquidar jornada actual'
                        }
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#171614] px-3 py-2 text-xs font-semibold text-white hover:bg-[#2B2926] disabled:opacity-40 transition-colors"
                      >
                        <CalendarCheck className="h-3.5 w-3.5 text-[#F59E0B]" />
                        Cerrar Jornada
                      </button>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditDriverModal(drv)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-xs font-semibold text-[#171614] hover:bg-[#F8F7F4]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDriver(drv)}
                          disabled={activeCount > 0}
                          title={activeCount > 0 ? 'Tiene una entrega en camino' : 'Eliminar perfil'}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEE2E2] disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Eliminar
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Historial de Jornadas y Liquidaciones */}
            <div className="rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#171614] flex items-center gap-2">
                    <History className="h-5 w-5 text-[#D94E28]" />
                    Historial de Jornadas y Liquidaciones
                  </h2>
                  <p className="text-xs text-[#5C5852]">
                    Registro permanente de cierres diarios realizados por cada motorizado o desde caja POS.
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#5C5852] tabular-nums">
                  {(data.shiftClosures || []).length} cierres registrados
                </span>
              </div>

              {(data.shiftClosures || []).length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#E5E2DC] bg-[#FAF9F6] p-6 text-center text-xs text-[#5C5852]">
                  Aún no hay jornadas cerradas. Al finalizar el día o presionar &ldquo;Cerrar Jornada&rdquo;, el resumen quedará guardado aquí y los contadores diarios volverán a ₡0.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#EFECE6] text-[#5C5852]">
                        <th className="py-2.5 pr-3 font-semibold">Fecha</th>
                        <th className="py-2.5 px-3 font-semibold">Motorizado</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Entregas</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Ganancia</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Efectivo Liquidado</th>
                        <th className="py-2.5 px-3 font-semibold text-right">SINPE / Tarjeta</th>
                        <th className="py-2.5 pl-3 font-semibold">Observación</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFECE6]">
                      {(data.shiftClosures || []).slice(0, 20).map((closure) => (
                        <tr key={closure.id} className="hover:bg-[#FAF9F6]">
                          <td className="py-2.5 pr-3 font-medium text-[#171614] whitespace-nowrap">
                            {formatBusinessDateLabel(closure.businessDate)}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-[#171614] whitespace-nowrap">
                            {closure.driverName}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            {closure.tripsCount}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-[#15803D] tabular-nums">
                            {formatCurrency(closure.totalEarnings)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-[#D94E28] tabular-nums">
                            {formatCurrency(closure.cashToSettle)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#5C5852] tabular-nums">
                            {formatCurrency(closure.sinpeTotal + closure.cardTotal)}
                          </td>
                          <td className="py-2.5 pl-3 text-[#5C5852] max-w-[220px] truncate">
                            {closure.notes || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* POS CLOSE DRIVER SHIFT MODAL */}
      {shiftCloseTarget && (() => {
        const stats = driverTodayStatsMap.get(shiftCloseTarget.id) || {
          tripsCount: 0,
          totalEarnings: 0,
          cashToSettle: 0,
          sinpeTotal: 0,
          cardTotal: 0,
        };
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <form
              onSubmit={handlePosCloseDriverShift}
              className="w-full max-w-md rounded-2xl border border-[#E5E2DC] bg-white p-6 space-y-4 shadow-xl"
            >
              <div className="flex items-center justify-between border-b border-[#EFECE6] pb-3">
                <div>
                  <h3 className="font-display text-lg font-bold text-[#171614]">
                    Cerrar Jornada — {shiftCloseTarget.name}
                  </h3>
                  <p className="text-xs text-[#5C5852]">
                    Liquidación del día {formatBusinessDateLabel(todayDateKey)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShiftCloseTarget(null)}
                  className="rounded-lg p-1 text-[#5C5852] hover:bg-[#F8F7F4]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="rounded-xl bg-[#FAF9F6] border border-[#EFECE6] p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#5C5852]">Entregas completadas hoy:</span>
                  <strong className="text-[#171614] tabular-nums">{stats.tripsCount}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5C5852]">Ganancia del motorizado:</span>
                  <strong className="text-[#15803D] tabular-nums">{formatCurrency(stats.totalEarnings)}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5C5852]">Efectivo a entregar en caja:</span>
                  <strong className="text-[#D94E28] tabular-nums">{formatCurrency(stats.cashToSettle)}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5C5852]">Cobros SINPE / Tarjeta:</span>
                  <strong className="text-[#171614] tabular-nums">
                    {formatCurrency(stats.sinpeTotal + stats.cardTotal)}
                  </strong>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171614] mb-1">
                  Observaciones de caja (opcional)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={posShiftNotes}
                  onChange={(e) => setPosShiftNotes(e.target.value)}
                  placeholder="Ej. Efectivo recibido completo en caja principal"
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-[#171614] cursor-pointer">
                <input
                  type="checkbox"
                  checked={posShiftGoOffline}
                  onChange={(e) => setPosShiftGoOffline(e.target.checked)}
                  className="rounded border-[#E5E2DC] text-[#D94E28] focus:ring-[#D94E28]"
                />
                <span>Marcar motorizado como &ldquo;Fuera de línea&rdquo; al cerrar jornada</span>
              </label>

              <p className="text-[11px] text-[#5C5852]">
                Al confirmar, las métricas diarias del motorizado volverán a ₡0 y el cierre quedará registrado en el historial.
              </p>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShiftCloseTarget(null)}
                  className="rounded-lg border border-[#E5E2DC] px-4 py-2 text-xs font-semibold text-[#5C5852] hover:bg-[#F8F7F4]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={closingShift}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#D94E28] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BF3F1D] disabled:opacity-50"
                >
                  <CalendarCheck className="h-3.5 w-3.5" />
                  {closingShift ? 'Cerrando...' : 'Confirmar Liquidación'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* DRIVER CREATE / EDIT MODAL */}
      {driverModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveDriver}
            className="w-full max-w-md rounded-2xl border border-[#E5E2DC] bg-white p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-[#EFECE6] pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#171614]">
                  {editingDriver ? 'Editar Motorizado' : 'Registrar Nuevo Motorizado'}
                </h3>
                <p className="text-xs text-[#5C5852]">
                  Visible para clientes cuando el repartidor tome un pedido Express.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDriverModalOpen(false)}
                className="rounded-lg p-1 text-[#5C5852] hover:bg-[#F8F7F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171614] mb-1">
                Nombre completo *
              </label>
              <input
                required
                type="text"
                maxLength={80}
                value={driverForm.name}
                onChange={(e) => setDriverForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Ej. Andrey Solano"
                className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#171614] mb-1">
                  Teléfono / WhatsApp *
                </label>
                <input
                  required
                  type="tel"
                  maxLength={30}
                  value={driverForm.phone}
                  onChange={(e) => setDriverForm((f) => ({ ...f, phone: e.target.value }))}
                  placeholder="Ej. 8899-4422"
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171614] mb-1">
                  Correo electrónico *
                </label>
                <input
                  required
                  type="email"
                  maxLength={120}
                  value={driverForm.email}
                  onChange={(e) => setDriverForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder="repartidor@correo.com"
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#171614] mb-1">
                  Vehículo / Moto *
                </label>
                <input
                  required
                  type="text"
                  maxLength={80}
                  value={driverForm.vehicle}
                  onChange={(e) => setDriverForm((f) => ({ ...f, vehicle: e.target.value }))}
                  placeholder="Ej. Moto Honda Navi 110"
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171614] mb-1">
                  Placa *
                </label>
                <input
                  required
                  type="text"
                  maxLength={24}
                  value={driverForm.plate}
                  onChange={(e) =>
                    setDriverForm((f) => ({ ...f, plate: e.target.value.toUpperCase() }))
                  }
                  placeholder="Ej. M-504812"
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm font-mono uppercase focus:border-[#D94E28] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171614] mb-1">
                Notas de identificación (opcional)
              </label>
              <input
                type="text"
                maxLength={200}
                value={driverForm.notes}
                onChange={(e) => setDriverForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Ej. Casco negro, mochila térmica roja"
                className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
              />
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-[#171614]">
              <input
                type="checkbox"
                checked={driverForm.online}
                onChange={(e) => setDriverForm((f) => ({ ...f, online: e.target.checked }))}
                className="rounded border-[#E5E2DC]"
              />
              Disponible inmediatamente para recibir pedidos Express
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDriverModalOpen(false)}
                className="rounded-lg border border-[#E5E2DC] px-4 py-2 text-xs font-semibold text-[#5C5852] hover:bg-[#F8F7F4]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingDriver}
                className="rounded-lg bg-[#D94E28] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BF3F1D] disabled:opacity-50"
              >
                {savingDriver
                  ? 'Guardando...'
                  : editingDriver
                  ? 'Guardar cambios'
                  : 'Crear motorizado'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CATEGORY MODAL */}
      {categoryModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveCategory}
            className="w-full max-w-md rounded-2xl border border-[#E5E2DC] bg-white p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">
                {editingCategory ? 'Editar Categoría' : 'Nueva Categoría'}
              </h3>
              <button
                type="button"
                onClick={() => setCategoryModalOpen(false)}
                className="rounded-lg p-1 text-[#5C5852] hover:bg-[#F8F7F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5C5852] mb-1">
                Nombre de Categoría *
              </label>
              <input
                required
                type="text"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Ej. COMBOS FAMILIARES"
                className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm uppercase focus:border-[#D94E28] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5C5852] mb-1">
                Orden de Visualización
              </label>
              <input
                type="number"
                value={catSortOrder}
                onChange={(e) => setCatSortOrder(e.target.value)}
                className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-sm"
              />
            </div>

            <label className="flex items-center justify-between rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3 text-xs cursor-pointer">
              <span className="font-semibold text-[#171614]">Visible en Tienda Online</span>
              <input
                type="checkbox"
                checked={catActive}
                onChange={(e) => setCatActive(e.target.checked)}
                className="h-4 w-4 accent-[#D94E28]"
              />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCategoryModalOpen(false)}
                className="rounded-lg border border-[#E5E2DC] px-4 py-2 text-xs font-semibold text-[#5C5852]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingMenu}
                className="rounded-lg bg-[#D94E28] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BF3F1D] disabled:opacity-50"
              >
                {savingMenu ? 'Guardando...' : 'Guardar Categoría'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PRODUCT CREATE / EDIT MODAL */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveProduct}
            className="w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[#E5E2DC] bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-[#E5E2DC] px-6 py-4">
              <h3 className="font-display text-lg font-bold">
                {prodForm.id ? `Editar: ${prodForm.name}` : 'Nuevo Producto en Menú'}
              </h3>
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="rounded-lg p-1 text-[#5C5852] hover:bg-[#F8F7F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Image + Basic Name/Cat */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
                <div className="sm:col-span-4 space-y-2">
                  <div className="aspect-[4/3] w-full rounded-xl border border-[#E5E2DC] bg-[#EFECE6] overflow-hidden flex items-center justify-center">
                    {prodForm.image ? (
                      <img
                        src={prodForm.image}
                        alt={prodForm.name || 'Vista previa'}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <UtensilsCrossed className="h-8 w-8 text-[#8C877E]" />
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="flex-1 text-center cursor-pointer rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFECE6]">
                      Subir foto
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleImageFileSelect}
                        className="hidden"
                      />
                    </label>
                    {prodForm.image && (
                      <button
                        type="button"
                        onClick={() => setProdForm((p) => ({ ...p, image: '' }))}
                        className="rounded-lg border border-[#E5E2DC] px-2.5 py-1.5 text-xs text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                </div>

                <div className="sm:col-span-8 space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-[#5C5852] mb-1">
                      Nombre del Producto *
                    </label>
                    <input
                      required
                      type="text"
                      value={prodForm.name}
                      onChange={(e) => setProdForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder="Ej. 4 PIEZAS"
                      className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5C5852] mb-1">
                      Categoría *
                    </label>
                    <select
                      value={prodForm.categoryId}
                      onChange={(e) => setProdForm((p) => ({ ...p, categoryId: e.target.value }))}
                      className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-sm"
                    >
                      {sortedCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5C5852] mb-1">
                      Descripción para clientes
                    </label>
                    <textarea
                      rows={2}
                      value={prodForm.description}
                      onChange={(e) => setProdForm((p) => ({ ...p, description: e.target.value }))}
                      placeholder="Opcional: ingredientes o detalles de la porción"
                      className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Pricing & Tax */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-4">
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Precio Final (₡) *
                  </label>
                  <input
                    required
                    type="number"
                    min={0}
                    step="any"
                    value={prodForm.price}
                    onChange={(e) => setProdForm((p) => ({ ...p, price: e.target.value }))}
                    className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Costo (₡)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={prodForm.cost}
                    onChange={(e) => setProdForm((p) => ({ ...p, cost: e.target.value }))}
                    className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Tarifa IVA
                  </label>
                  <select
                    value={prodForm.taxRate}
                    onChange={(e) => setProdForm((p) => ({ ...p, taxRate: e.target.value }))}
                    className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 font-mono text-sm"
                  >
                    <option value="0.13">13% IVA</option>
                    <option value="0.04">4%</option>
                    <option value="0.01">1%</option>
                    <option value="0">0% Exento</option>
                  </select>
                </div>
                <div className="flex flex-col justify-center text-xs tabular-nums">
                  <span className="text-[#5C5852]">Neto: {formatCurrency(previewNet)}</span>
                  <span className="text-[#5C5852]">IVA: {formatCurrency(previewTax)}</span>
                </div>
              </div>

              {/* POS Codes & Logistics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">SKU POS</label>
                  <input
                    type="text"
                    value={prodForm.posSku}
                    onChange={(e) => setProdForm((p) => ({ ...p, posSku: e.target.value }))}
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Cód. Comercial
                  </label>
                  <input
                    type="text"
                    value={prodForm.commercialCode}
                    onChange={(e) =>
                      setProdForm((p) => ({ ...p, commercialCode: e.target.value }))
                    }
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">Estación</label>
                  <select
                    value={prodForm.station}
                    onChange={(e) => setProdForm((p) => ({ ...p, station: e.target.value }))}
                    className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-xs"
                  >
                    <option value="ALL">ALL</option>
                    <option value="PLANCHA_ARMADO">PLANCHA_ARMADO</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Inventario
                  </label>
                  <input
                    type="number"
                    value={prodForm.inventory}
                    onChange={(e) => setProdForm((p) => ({ ...p, inventory: e.target.value }))}
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 font-mono text-xs tabular-nums"
                  />
                </div>
              </div>

              {/* Modifiers Editor */}
              <div className="space-y-2.5 rounded-xl border border-[#E5E2DC] p-4">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[#171614]">
                    Modificadores / Extras ({prodForm.modifiers.length})
                  </label>
                  <span className="text-[11px] text-[#6B665F]">
                    Precio 0 = opción sin costo adicional
                  </span>
                </div>

                {prodForm.modifiers.length > 0 && (
                  <div className="divide-y divide-[#F0EDE7] border border-[#E5E2DC] rounded-lg">
                    {prodForm.modifiers.map((mod) => (
                      <div
                        key={mod.id}
                        className="flex items-center justify-between px-3 py-2 text-xs"
                      >
                        <span className="font-medium text-[#171614]">{mod.name}</span>
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-[#5C5852] tabular-nums">
                            +{formatCurrency(mod.price)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveModifierFromForm(mod.id)}
                            className="text-[#B91C1C] hover:underline"
                          >
                            Quitar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <input
                    type="text"
                    value={newModName}
                    onChange={(e) => setNewModName(e.target.value)}
                    placeholder="Nombre modificador (ej. CON QUESO)"
                    className="flex-1 min-w-[180px] rounded-lg border border-[#E5E2DC] px-3 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    min={0}
                    value={newModPrice}
                    onChange={(e) => setNewModPrice(e.target.value)}
                    placeholder="Precio +"
                    className="w-24 rounded-lg border border-[#E5E2DC] px-3 py-1.5 font-mono text-xs tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={handleAddModifierToForm}
                    className="rounded-lg bg-[#171614] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#D94E28]"
                  >
                    + Agregar
                  </button>
                </div>
              </div>

              {/* Status Checkboxes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center justify-between rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3 text-xs cursor-pointer">
                  <span className="font-semibold">Activo en catálogo</span>
                  <input
                    type="checkbox"
                    checked={prodForm.active}
                    onChange={(e) => setProdForm((p) => ({ ...p, active: e.target.checked }))}
                    className="h-4 w-4 accent-[#D94E28]"
                  />
                </label>
                <label className="flex items-center justify-between rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3 text-xs cursor-pointer">
                  <span className="font-semibold">Disponible en cocina (stock)</span>
                  <input
                    type="checkbox"
                    checked={prodForm.available}
                    onChange={(e) => setProdForm((p) => ({ ...p, available: e.target.checked }))}
                    className="h-4 w-4 accent-[#15803D]"
                  />
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#E5E2DC] bg-[#F8F7F4] px-6 py-4">
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="rounded-lg border border-[#E5E2DC] bg-white px-4 py-2 text-xs font-semibold text-[#5C5852]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingMenu}
                className="rounded-lg bg-[#D94E28] px-5 py-2 text-xs font-semibold text-white hover:bg-[#BF3F1D] disabled:opacity-50"
              >
                {savingMenu ? 'Guardando...' : 'Guardar Producto'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
