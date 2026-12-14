import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  CheckCircle2,
  AlertTriangle,
  ArrowUpRight,
  Camera,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Copy,
  FileDown,
  History,
  Loader2,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Truck,
  Wrench,
  X,
} from 'lucide-react';
import {
  OrderRecord,
  OrderSyncState,
  QuoteDeliveryStage,
  QuoteItemType,
  VEHICLE_DRAFT_KEY,
  VehicleIdentification,
  WHATSAPP_DISPLAY,
  SECONDARY_PHONE_DISPLAY,
  clampQuantity,
  validatePhone,
  formatVehicleIdentification,
  buildDirectQuoteWhatsAppUrl,
  buildFollowUpWhatsAppUrl,
  buildMultiVehicleFollowUpWhatsAppUrl,
  generateUid,
  getDisplayProtocol,
} from '../utils/catalogLogic';
import { dataSync, QuoteBatchEntrySummary } from '../utils/dataSync';
import { MAX_BATCH_VEHICLES, QuoteSecurityError } from '../utils/quoteSecurity';
import {
  classifyQuoteErrorCategory,
  trackFunnelEvent,
} from '../utils/conversionAnalytics';
import { getBusinessHoursStatus } from '../utils/businessHours';
import {
  DEFAULT_QUICK_PARTS,
  QUOTE_SEGMENTS,
  QuickPartSuggestion,
  QuoteSegmentId,
  getSegmentById,
} from '../data/segments';
import { ScrollReveal } from './ScrollReveal';
import { QuoteStatusTracker } from './QuoteStatusTracker';
import {
  HOSE_BRAID_OPTIONS,
  HOSE_DIAMETER_OPTIONS,
  HOSE_FITTING_ANGLES,
  HOSE_FITTING_TYPES,
  HydraulicHoseSpec,
  buildHydraulicHoseDescription,
  buildPartPhotoWhatsAppUrl,
  formatBrazilianPhoneInput,
  formatBrazilianPlateInput,
  formatQuoteSummaryText,
  parseBulkPartsList,
} from '../utils/quoteHelpers';

type ActivePartTool = 'quick' | 'hose' | 'bulk' | null;

const DEFAULT_HOSE_SPEC: HydraulicHoseSpec = {
  braid: '2SN',
  diameter: '1/2"',
  lengthValue: '1.5',
  lengthUnit: 'm',
  end1Type: 'JIC 37°',
  end1Angle: 'Reto',
  end2Type: 'JIC 37°',
  end2Angle: 'Reto',
  quantity: 1,
};

interface AdditionalPartEntry {
  id: string;
  itemType: QuoteItemType;
  description: string;
  techNote: string;
  quantity: number;
}

interface VehicleFormEntry {
  id: string;
  model: string;
  engine: string;
  year: string;
  plate: string;
  chassis: string;
  showOptionalIds: boolean;
  partItemType: QuoteItemType;
  partDescription: string;
  partTechNote: string;
  partQuantity: number;
  additionalParts: AdditionalPartEntry[];
}

export interface PrefilledPartRequest {
  token: number;
  description: string;
  itemType: QuoteItemType;
}

interface CatalogSectionProps {
  onToast: (msg: string) => void;
  selectedSegmentId: QuoteSegmentId | null;
  onSelectSegment: (id: QuoteSegmentId | null) => void;
  vehicleInfo: VehicleIdentification;
  onUpdateVehicleInfo: (info: VehicleIdentification) => void;
  onOpenPrivacyPolicy?: () => void;
  segmentPulseKey?: number;
  prefilledPartRequest?: PrefilledPartRequest | null;
}

function createVehicleEntry(
  seed?: Partial<VehicleIdentification>
): VehicleFormEntry {
  const plate = seed?.plate || '';
  const chassis = seed?.chassis || '';
  return {
    id: `veh-${generateUid()}`,
    model: seed?.model || '',
    engine: seed?.engine || '',
    year: seed?.year || '',
    plate,
    chassis,
    showOptionalIds: Boolean(plate.trim() || chassis.trim()),
    partItemType: 'part',
    partDescription: '',
    partTechNote: '',
    partQuantity: 1,
    additionalParts: [],
  };
}

function collectValidPartsForVehicle(vehicle: VehicleFormEntry): {
  itemType: QuoteItemType;
  description: string;
  techNote: string;
  quantity: number;
}[] {
  const list: {
    itemType: QuoteItemType;
    description: string;
    techNote: string;
    quantity: number;
  }[] = [];

  if (vehicle.partDescription.trim()) {
    list.push({
      itemType: vehicle.partItemType,
      description: vehicle.partDescription.trim(),
      techNote: vehicle.partTechNote.trim(),
      quantity: clampQuantity(vehicle.partQuantity),
    });
  }

  for (const extra of vehicle.additionalParts) {
    if (extra.description.trim()) {
      list.push({
        itemType: extra.itemType,
        description: extra.description.trim(),
        techNote: extra.techNote.trim(),
        quantity: clampQuantity(extra.quantity),
      });
    }
  }

  return list;
}

function countDraftItemsForVehicle(vehicle: VehicleFormEntry): number {
  const validCount = collectValidPartsForVehicle(vehicle).length;
  if (validCount > 0) return validCount;
  return vehicle.additionalParts.length > 0 ? 1 + vehicle.additionalParts.length : 0;
}

function toVehicleIdentification(entry: VehicleFormEntry): VehicleIdentification {
  return {
    model: entry.model,
    ...(entry.engine.trim() ? { engine: entry.engine } : { engine: '' }),
    year: entry.year,
    plate: entry.plate,
    chassis: entry.chassis,
  };
}

export const CatalogSection: React.FC<CatalogSectionProps> = React.memo(({
  onToast,
  selectedSegmentId,
  onSelectSegment,
  vehicleInfo,
  onUpdateVehicleInfo,
  onOpenPrivacyPolicy,
  segmentPulseKey = 0,
  prefilledPartRequest = null,
}) => {
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [customerCity, setCustomerCity] = useState('');
  const [honeypot, setHoneypot] = useState('');

  const [vehicles, setVehicles] = useState<VehicleFormEntry[]>(() => [
    createVehicleEntry(vehicleInfo),
  ]);
  const [activeVehicleIndex, setActiveVehicleIndex] = useState(0);
  const [showCopyMenu, setShowCopyMenu] = useState(false);
  const [isSegmentPulsing, setIsSegmentPulsing] = useState(false);

  const [nameError, setNameError] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [vehicleError, setVehicleError] = useState('');
  const [partError, setPartError] = useState('');
  const [networkError, setNetworkError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [retryingSync, setRetryingSync] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [copiedProtocol, setCopiedProtocol] = useState(false);
  const [copiedSummaryId, setCopiedSummaryId] = useState<string | null>(null);
  const [whatsappOpenedForDocId, setWhatsappOpenedForDocId] = useState<string | null>(null);
  const [restoredDraftNotice, setRestoredDraftNotice] = useState<boolean>(() =>
    Boolean(
      vehicleInfo.model.trim() ||
        (vehicleInfo.engine || '').trim() ||
        vehicleInfo.year.trim() ||
        vehicleInfo.plate.trim() ||
        vehicleInfo.chassis.trim()
    )
  );
  const [businessHours, setBusinessHours] = useState(() => getBusinessHoursStatus());
  const [liveDeliveryStage, setLiveDeliveryStage] = useState<QuoteDeliveryStage | null>(null);
  const [activePartTool, setActivePartTool] = useState<ActivePartTool>(null);
  const [showPrimaryTechNote, setShowPrimaryTechNote] = useState(false);
  const [hoseSpec, setHoseSpec] = useState<HydraulicHoseSpec>(DEFAULT_HOSE_SPEC);
  const [bulkPasteText, setBulkPasteText] = useState('');
  const [recentOrders, setRecentOrders] = useState<OrderRecord[]>(() =>
    dataSync.getOrders().slice(0, 6)
  );
  const [showRecentOrders, setShowRecentOrders] = useState(false);
  const inFlightRef = useRef(false);
  const formStartedRef = useRef(false);
  const resultCardRef = useRef<HTMLDivElement | null>(null);
  const lastAppliedPrefillTokenRef = useRef<number>(0);

  const activeSegment = getSegmentById(selectedSegmentId);
  const quickPartSuggestions = activeSegment?.quickParts ?? DEFAULT_QUICK_PARTS;
  const safeActiveIndex = Math.min(activeVehicleIndex, Math.max(0, vehicles.length - 1));
  const activeVehicle = vehicles[safeActiveIndex] || vehicles[0];
  const isMultiVehicle = vehicles.length >= 2;
  const hosePreview = useMemo(() => buildHydraulicHoseDescription(hoseSpec), [hoseSpec]);
  const parsedBulkPreview = useMemo(
    () => parseBulkPartsList(bulkPasteText),
    [bulkPasteText]
  );
  const hasAnyVehicleDraftContent = Boolean(
    activeVehicle.model.trim() ||
      activeVehicle.engine.trim() ||
      activeVehicle.year.trim() ||
      activeVehicle.plate.trim() ||
      activeVehicle.chassis.trim() ||
      activeVehicle.partDescription.trim() ||
      activeVehicle.partTechNote.trim() ||
      activeVehicle.additionalParts.length > 0
  );

  // Refresh business hours indicator every minute
  useEffect(() => {
    const interval = window.setInterval(() => {
      setBusinessHours(getBusinessHoursStatus());
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  // Keep local recent quotes history synced whenever orders are created/updated
  useEffect(() => {
    const refreshRecent = () => {
      setRecentOrders(dataSync.getOrders().slice(0, 6));
    };
    refreshRecent();
    dataSync.addEventListener('orders-updated', refreshRecent);
    return () => {
      dataSync.removeEventListener('orders-updated', refreshRecent);
    };
  }, []);

  const [submittedQuote, setSubmittedQuote] = useState<{
    docId: string;
    order: OrderRecord;
    syncState: OrderSyncState;
    deliveryStage: QuoteDeliveryStage;
    persistedInDatabase: boolean;
    confirmedAt?: string;
    followUpWhatsappUrl: string;
    pecaResumo: string;
    isBatch?: boolean;
    batchId?: string;
    batchCode?: string;
    batchTotal?: number;
    batchEntries?: QuoteBatchEntrySummary[];
    errorCode?: string;
    errorMessage?: string;
  } | null>(null);

  // Highlight form card briefly when a segment card is clicked
  useEffect(() => {
    if (!segmentPulseKey) return;
    setIsSegmentPulsing(true);
    const timer = window.setTimeout(() => setIsSegmentPulsing(false), 1400);
    return () => window.clearTimeout(timer);
  }, [segmentPulseKey]);

  // Pre-fill or append a part selected from the visual parts gallery
  useEffect(() => {
    if (
      !prefilledPartRequest ||
      !prefilledPartRequest.description.trim() ||
      prefilledPartRequest.token === lastAppliedPrefillTokenRef.current
    ) {
      return;
    }
    lastAppliedPrefillTokenRef.current = prefilledPartRequest.token;
    const cleanDesc = prefilledPartRequest.description.trim();
    const itemType = prefilledPartRequest.itemType;

    setSubmittedQuote(null);
    setPartError('');
    setVehicles((prev) => {
      const targetIdx = Math.min(activeVehicleIndex, Math.max(0, prev.length - 1));
      const target = prev[targetIdx];
      if (!target) return prev;
      const next = [...prev];

      if (!target.partDescription.trim()) {
        next[targetIdx] = {
          ...target,
          partDescription: cleanDesc,
          partItemType: itemType,
        };
        return next;
      }

      const normalizedIncoming = cleanDesc.toLowerCase();
      const alreadyExists =
        target.partDescription.trim().toLowerCase() === normalizedIncoming ||
        target.additionalParts.some(
          (entry) => entry.description.trim().toLowerCase() === normalizedIncoming
        );
      if (alreadyExists) {
        return prev;
      }

      next[targetIdx] = {
        ...target,
        additionalParts: [
          ...target.additionalParts,
          {
            id: `part-${generateUid()}`,
            itemType,
            description: cleanDesc,
            techNote: '',
            quantity: 1,
          },
        ],
      };
      return next;
    });
  }, [prefilledPartRequest, activeVehicleIndex]);

  // Keep Vehicle 1 synced if vehicleInfo draft changes externally (e.g., reset or modal update)
  useEffect(() => {
    setVehicles((prev) => {
      const first = prev[0];
      if (!first) return prev;
      const incomingEngine = vehicleInfo.engine || '';
      if (
        first.model === vehicleInfo.model &&
        first.engine === incomingEngine &&
        first.year === vehicleInfo.year &&
        first.plate === vehicleInfo.plate &&
        first.chassis === vehicleInfo.chassis
      ) {
        return prev;
      }
      const next = [...prev];
      next[0] = {
        ...first,
        model: vehicleInfo.model,
        engine: incomingEngine,
        year: vehicleInfo.year,
        plate: vehicleInfo.plate,
        chassis: vehicleInfo.chassis,
        showOptionalIds:
          first.showOptionalIds ||
          Boolean(vehicleInfo.plate.trim() || vehicleInfo.chassis.trim()),
      };
      return next;
    });
  }, [
    vehicleInfo.model,
    vehicleInfo.engine,
    vehicleInfo.year,
    vehicleInfo.plate,
    vehicleInfo.chassis,
  ]);

  // Sync Vehicle 1 back to App's vehicleInfo draft safely after commit (never inside setVehicles updater)
  const firstVehicle = vehicles[0];
  useEffect(() => {
    if (!firstVehicle) return;
    const currentEngine = vehicleInfo.engine || '';
    if (
      firstVehicle.model === vehicleInfo.model &&
      firstVehicle.engine === currentEngine &&
      firstVehicle.year === vehicleInfo.year &&
      firstVehicle.plate === vehicleInfo.plate &&
      firstVehicle.chassis === vehicleInfo.chassis
    ) {
      return;
    }
    onUpdateVehicleInfo({
      model: firstVehicle.model,
      engine: firstVehicle.engine,
      year: firstVehicle.year,
      plate: firstVehicle.plate,
      chassis: firstVehicle.chassis,
    });
  }, [
    firstVehicle?.model,
    firstVehicle?.engine,
    firstVehicle?.year,
    firstVehicle?.plate,
    firstVehicle?.chassis,
  ]);

  // Recover any unsent quote on mount so customer never loses their work
  useEffect(() => {
    const pendingList = dataSync.getPendingOrders();
    if (pendingList.length > 0) {
      const latest = pendingList[0];
      const pecaResumo = latest.pecaSolicitada || latest.notes || 'Peça sob consulta';
      const pecasListaVertical = latest.items.map(
        (p) => `${p.name} (Qtd: ${p.quantity})`
      );
      const recoveredStage: QuoteDeliveryStage =
        latest.deliveryStage === 'failed'
          ? 'failed'
          : latest.cloudState === 'partial_sync'
            ? 'server_received'
            : 'local_pending';

      const isRecoveredBatch =
        Boolean(latest.batchVehicles && latest.batchVehicles.length >= 2) ||
        Boolean(latest.batchTotal && latest.batchTotal >= 2);
      const recoveredBatchEntries: QuoteBatchEntrySummary[] | undefined =
        latest.batchVehicles && latest.batchVehicles.length >= 2
          ? latest.batchVehicles.map((v, idx) => {
              const itemsList = v.items.map((item) => {
                const prefix = item.itemType === 'service' ? '[Serviço] ' : '';
                const desc = item.description ? ` — ${item.description}` : '';
                return `${prefix}${item.name}${desc} (Qtd: ${item.quantity})`;
              });
              return {
                requestId: `${latest.id}-V${idx + 1}`,
                protocol: '',
                batchIndex: idx + 1,
                vehicleSummary: formatVehicleIdentification(v.vehicleInfo),
                pecaSolicitada: itemsList.join(' | '),
                itemsList,
              };
            })
          : undefined;

      setSubmittedQuote((prev) =>
        prev ?? {
          docId: latest.id,
          order: latest,
          syncState: latest.cloudState,
          deliveryStage: recoveredStage,
          persistedInDatabase: false,
          followUpWhatsappUrl:
            isRecoveredBatch && recoveredBatchEntries
              ? buildMultiVehicleFollowUpWhatsAppUrl({
                  batchCode: 'Aguardando código',
                  isConfirmed: false,
                  nome: latest.customer.name,
                  telefone: latest.customer.phone,
                  cidade: latest.customer.city,
                  vehicles: recoveredBatchEntries.map((entry) => ({
                    protocol: entry.protocol,
                    veiculo: entry.vehicleSummary,
                    pecasLista: entry.itemsList,
                  })),
                })
              : buildFollowUpWhatsAppUrl({
                  protocol: getDisplayProtocol(latest.protocol, false),
                  nome: latest.customer.name,
                  telefone: latest.customer.phone,
                  veiculo: latest.vehicle,
                  peca: pecaResumo,
                  pecasLista: pecasListaVertical,
                }),
          pecaResumo,
          isBatch: isRecoveredBatch,
          batchId: latest.batchId,
          batchCode: latest.batchCode,
          batchTotal: latest.batchTotal,
          batchEntries: recoveredBatchEntries,
          errorMessage: latest.lastSyncError,
        }
      );
    }
  }, []);

  const markFormStarted = (source: string) => {
    if (formStartedRef.current) return;
    formStartedRef.current = true;
    trackFunnelEvent('quote_form_start', {
      source,
      channel: 'site_form',
      segment: activeSegment?.title,
    });
  };

  const updateVehicleAt = (
    index: number,
    updater: (current: VehicleFormEntry) => VehicleFormEntry
  ) => {
    setVehicles((prev) => {
      if (!prev[index]) return prev;
      const next = [...prev];
      next[index] = updater(prev[index]);
      return next;
    });
  };

  const updateActiveVehicle = (patch: Partial<VehicleFormEntry>) => {
    updateVehicleAt(safeActiveIndex, (current) => ({ ...current, ...patch }));
  };

  const handleCopyProtocol = async (code: string) => {
    const cleanCode = code.trim();
    if (!cleanCode) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(cleanCode);
      } else if (typeof document !== 'undefined') {
        const helper = document.createElement('textarea');
        helper.value = cleanCode;
        helper.setAttribute('readonly', 'true');
        helper.className = 'sr-only';
        document.body.appendChild(helper);
        helper.select();
        document.execCommand('copy');
        document.body.removeChild(helper);
      }
      setCopiedProtocol(true);
      onToast(`Código ${cleanCode} copiado!`);
      window.setTimeout(() => setCopiedProtocol(false), 2200);
    } catch {
      onToast(`Protocolo: ${cleanCode}`);
    }
  };

  const handleCopyOrderSummary = async (
    order: OrderRecord,
    options?: {
      isConfirmed?: boolean;
      batchCode?: string;
      batchEntries?: QuoteBatchEntrySummary[];
    }
  ) => {
    const summaryText = formatQuoteSummaryText(order, options);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summaryText);
      } else if (typeof document !== 'undefined') {
        const helper = document.createElement('textarea');
        helper.value = summaryText;
        helper.setAttribute('readonly', 'true');
        helper.className = 'sr-only';
        document.body.appendChild(helper);
        helper.select();
        document.execCommand('copy');
        document.body.removeChild(helper);
      }
      setCopiedSummaryId(order.id);
      onToast('Resumo do pedido copiado! Pronto para colar no e-mail ou sistema.');
      window.setTimeout(() => {
        setCopiedSummaryId((current) => (current === order.id ? null : current));
      }, 2400);
    } catch {
      onToast('Não foi possível copiar o resumo automaticamente.');
    }
  };

  const handleClearVehicleDraft = () => {
    const cleared: VehicleFormEntry = createVehicleEntry();
    updateVehicleAt(safeActiveIndex, () => cleared);
    if (safeActiveIndex === 0) {
      onUpdateVehicleInfo({ model: '', engine: '', year: '', plate: '', chassis: '' });
      try {
        localStorage.removeItem(VEHICLE_DRAFT_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    setRestoredDraftNotice(false);
    setVehicleError('');
    setPartError('');
    onToast('Campos do veículo limpos.');
    window.setTimeout(() => {
      document.getElementById('section-vehicle-model')?.focus();
    }, 50);
  };

  const handleQuickPartSelect = (suggestion: QuickPartSuggestion) => {
    markFormStarted('site_form_quick_part');
    if (partError) setPartError('');

    const currentPrimary = activeVehicle.partDescription.trim();
    if (!currentPrimary) {
      updateActiveVehicle({
        partDescription: suggestion.label,
        partItemType: suggestion.itemType,
      });
      window.setTimeout(() => {
        document.getElementById('section-notes')?.focus();
      }, 40);
      return;
    }

    if (currentPrimary.toLowerCase() === suggestion.label.toLowerCase()) {
      onToast(`"${suggestion.label}" já está no item principal.`);
      return;
    }

    const alreadyInAdditional = activeVehicle.additionalParts.some(
      (item) => item.description.trim().toLowerCase() === suggestion.label.toLowerCase()
    );
    if (alreadyInAdditional) {
      onToast(`"${suggestion.label}" já foi adicionado à lista.`);
      return;
    }

    updateActiveVehicle({
      additionalParts: [
        ...activeVehicle.additionalParts,
        {
          id: `part-${generateUid()}`,
          itemType: suggestion.itemType,
          description: suggestion.label,
          techNote: '',
          quantity: 1,
        },
      ],
    });
    onToast(`"${suggestion.label}" adicionado ao orçamento.`);
  };

  const handleAddVehicle = () => {
    if (vehicles.length >= MAX_BATCH_VEHICLES) {
      onToast(`Limite de ${MAX_BATCH_VEHICLES} veículos por envio atingido.`);
      return;
    }
    markFormStarted('site_form_add_vehicle');
    const newEntry = createVehicleEntry();
    const nextIndex = vehicles.length;
    setVehicles((prev) => [...prev, newEntry]);
    setActiveVehicleIndex(nextIndex);
    setShowCopyMenu(false);
    if (vehicleError) setVehicleError('');
    if (partError) setPartError('');
    window.setTimeout(() => {
      document.getElementById('section-vehicle-model')?.focus();
    }, 60);
  };

  const handleRemoveVehicle = (indexToRemove: number) => {
    if (vehicles.length <= 1) return;
    const removedLabel =
      vehicles[indexToRemove]?.model.trim() || `Veículo ${indexToRemove + 1}`;
    const nextVehicles = vehicles.filter((_, idx) => idx !== indexToRemove);
    setVehicles(nextVehicles);
    setShowCopyMenu(false);

    if (indexToRemove === 0 && nextVehicles[0]) {
      onUpdateVehicleInfo(toVehicleIdentification(nextVehicles[0]));
    }

    if (safeActiveIndex >= nextVehicles.length) {
      setActiveVehicleIndex(nextVehicles.length - 1);
    } else if (indexToRemove < safeActiveIndex) {
      setActiveVehicleIndex(Math.max(0, safeActiveIndex - 1));
    }

    if (vehicleError) setVehicleError('');
    if (partError) setPartError('');
    onToast(`${removedLabel} removido do pedido.`);
  };

  const handleCopyPartsToTarget = (targetIndex: number | 'all') => {
    const source = activeVehicle;
    const validParts = collectValidPartsForVehicle(source);
    if (validParts.length === 0) {
      onToast('Preencha ao menos uma peça ou serviço neste veículo antes de copiar.');
      setShowCopyMenu(false);
      return;
    }

    const cloneAdditionalParts = () =>
      source.additionalParts
        .filter((item) => item.description.trim())
        .map((item) => ({
          ...item,
          id: `part-${generateUid()}`,
        }));

    setVehicles((prev) =>
      prev.map((veh, idx) => {
        if (idx === safeActiveIndex) return veh;
        if (targetIndex !== 'all' && idx !== targetIndex) return veh;

        const hasPrimary = Boolean(source.partDescription.trim());
        const clonedExtras = cloneAdditionalParts();

        if (hasPrimary) {
          return {
            ...veh,
            partItemType: source.partItemType,
            partDescription: source.partDescription,
            partTechNote: source.partTechNote,
            partQuantity: source.partQuantity,
            additionalParts: clonedExtras,
          };
        }

        const [firstExtra, ...restExtras] = clonedExtras;
        return {
          ...veh,
          partItemType: firstExtra?.itemType || 'part',
          partDescription: firstExtra?.description || '',
          partTechNote: firstExtra?.techNote || '',
          partQuantity: firstExtra?.quantity || 1,
          additionalParts: restExtras,
        };
      })
    );

    setShowCopyMenu(false);
    if (partError) setPartError('');
    if (targetIndex === 'all') {
      onToast('Peças copiadas para todos os outros veículos deste pedido.');
    } else {
      const targetName =
        vehicles[targetIndex]?.model.trim() || `Veículo ${targetIndex + 1}`;
      onToast(`Peças copiadas para ${targetName}.`);
    }
  };

  const handleAddAnotherPart = () => {
    updateVehicleAt(safeActiveIndex, (current) => ({
      ...current,
      additionalParts: [
        ...current.additionalParts,
        {
          id: `part-${generateUid()}`,
          itemType: 'part',
          description: '',
          techNote: '',
          quantity: 1,
        },
      ],
    }));
    if (partError) setPartError('');
  };

  const handleUpdateAdditionalPart = (
    partId: string,
    patch: Partial<
      Pick<AdditionalPartEntry, 'itemType' | 'description' | 'techNote' | 'quantity'>
    >
  ) => {
    updateVehicleAt(safeActiveIndex, (current) => ({
      ...current,
      additionalParts: current.additionalParts.map((item) =>
        item.id === partId ? { ...item, ...patch } : item
      ),
    }));
    if (partError) setPartError('');
  };

  const handleRemoveAdditionalPart = (partId: string) => {
    updateVehicleAt(safeActiveIndex, (current) => ({
      ...current,
      additionalParts: current.additionalParts.filter((item) => item.id !== partId),
    }));
  };

  const handleAddBuiltHose = () => {
    markFormStarted('site_form_hose_builder');
    if (partError) setPartError('');
    const built = buildHydraulicHoseDescription(hoseSpec);

    if (!activeVehicle.partDescription.trim()) {
      updateActiveVehicle({
        partItemType: 'service',
        partDescription: built.description,
        partTechNote: built.techNote,
        partQuantity: built.quantity,
      });
      setShowPrimaryTechNote(true);
    } else {
      updateActiveVehicle({
        additionalParts: [
          ...activeVehicle.additionalParts,
          {
            id: `part-${generateUid()}`,
            itemType: 'service',
            description: built.description,
            techNote: built.techNote,
            quantity: built.quantity,
          },
        ],
      });
    }

    setActivePartTool(null);
    onToast('Mangueira hidráulica adicionada ao pedido.');
  };

  const handleImportBulkParts = () => {
    const parsed = parseBulkPartsList(bulkPasteText);
    if (parsed.length === 0) {
      onToast('Cole ao menos 1 linha com nome da peça para importar.');
      return;
    }

    markFormStarted('site_form_bulk_paste');
    if (partError) setPartError('');

    const hasPrimary = Boolean(activeVehicle.partDescription.trim());
    if (!hasPrimary) {
      const [first, ...rest] = parsed;
      updateActiveVehicle({
        partItemType: first.itemType,
        partDescription: first.description,
        partQuantity: first.quantity,
        additionalParts: [
          ...activeVehicle.additionalParts,
          ...rest.map((item) => ({
            id: `part-${generateUid()}`,
            itemType: item.itemType,
            description: item.description,
            techNote: '',
            quantity: item.quantity,
          })),
        ],
      });
    } else {
      updateActiveVehicle({
        additionalParts: [
          ...activeVehicle.additionalParts,
          ...parsed.map((item) => ({
            id: `part-${generateUid()}`,
            itemType: item.itemType,
            description: item.description,
            techNote: '',
            quantity: item.quantity,
          })),
        ],
      });
    }

    setBulkPasteText('');
    setActivePartTool(null);
    onToast(
      parsed.length === 1
        ? '1 item importado para o orçamento.'
        : `${parsed.length} itens importados para o orçamento.`
    );
  };

  const handleDuplicateRecentOrder = (order: OrderRecord) => {
    setCustomerName(order.customer.name || '');
    setPhone(order.customer.phone || '');
    setCustomerCity(
      order.customer.city && order.customer.city !== 'Atendimento Nacional'
        ? order.customer.city
        : ''
    );

    const buildVehicleFromOrder = (
      vInfo: VehicleIdentification | undefined,
      fallbackVehicleText: string,
      items: OrderRecord['items']
    ): VehicleFormEntry => {
      const base = createVehicleEntry(
        vInfo && (vInfo.model || vInfo.year)
          ? vInfo
          : { model: fallbackVehicleText || '', year: '' }
      );
      const validItems = items.filter((item) => item.name?.trim());
      if (validItems.length === 0) return base;
      const [first, ...rest] = validItems;
      return {
        ...base,
        partItemType: first.itemType === 'service' ? 'service' : 'part',
        partDescription: first.name,
        partTechNote: first.description || '',
        partQuantity: clampQuantity(first.quantity),
        additionalParts: rest.map((item) => ({
          id: `part-${generateUid()}`,
          itemType: item.itemType === 'service' ? 'service' : 'part',
          description: item.name,
          techNote: item.description || '',
          quantity: clampQuantity(item.quantity),
        })),
      };
    };

    if (order.batchVehicles && order.batchVehicles.length >= 2) {
      const rebuiltVehicles = order.batchVehicles.map((entry) =>
        buildVehicleFromOrder(entry.vehicleInfo, '', entry.items)
      );
      setVehicles(rebuiltVehicles);
      setActiveVehicleIndex(0);
      if (rebuiltVehicles[0]?.partTechNote) setShowPrimaryTechNote(true);
    } else {
      const rebuilt = buildVehicleFromOrder(
        order.vehicleDetails,
        order.vehicle,
        order.items
      );
      setVehicles([rebuilt]);
      setActiveVehicleIndex(0);
      if (rebuilt.partTechNote) setShowPrimaryTechNote(true);
    }

    setSubmittedQuote(null);
    setShowRecentOrders(false);
    setNameError('');
    setPhoneError('');
    setVehicleError('');
    setPartError('');
    setNetworkError('');
    onToast(`Dados de ${order.batchCode || order.protocol} carregados no formulário.`);
    window.setTimeout(() => {
      document.getElementById('section-notes')?.focus();
    }, 60);
  };

  const buildRecentOrderWhatsAppUrl = (order: OrderRecord): string => {
    const isConfirmed =
      order.deliveryStage === 'confirmed_db' || order.cloudState === 'synced';
    const itemsList = order.items.map((item) => {
      const prefix = item.itemType === 'service' ? '[Serviço] ' : '';
      const note = item.description ? ` — ${item.description}` : '';
      return `${prefix}${item.name}${note} (Qtd: ${item.quantity})`;
    });
    return buildFollowUpWhatsAppUrl({
      protocol: getDisplayProtocol(order.batchCode || order.protocol, isConfirmed),
      nome: order.customer.name,
      telefone: order.customer.phone,
      veiculo: order.vehicle,
      peca: order.pecaSolicitada || itemsList.join(' | '),
      pecasLista: itemsList,
    });
  };

  // Visual progress steps: 1. Contato -> 2. Veículo(s) -> 3. Peças/Serviços
  const progressState = useMemo(() => {
    const contactDone =
      customerName.trim().length >= 2 && validatePhone(phone.trim());
    const vehiclesDone = vehicles.every(
      (v) => v.model.trim().length >= 2 && v.year.trim().length >= 2
    );
    const partsDone = vehicles.every(
      (v) => collectValidPartsForVehicle(v).length > 0
    );
    const totalValidItems = vehicles.reduce(
      (acc, v) => acc + collectValidPartsForVehicle(v).length,
      0
    );
    return { contactDone, vehiclesDone, partsDone, totalValidItems };
  }, [customerName, phone, vehicles]);

  const buildErrorFallbackWhatsAppUrl = (): string => {
    if (isMultiVehicle) {
      return buildMultiVehicleFollowUpWhatsAppUrl({
        batchCode: 'Aguardando código',
        isConfirmed: false,
        nome: customerName.trim() || 'Cliente',
        telefone: phone.trim() || 'Não informado',
        cidade: customerCity.trim() || undefined,
        vehicles: vehicles.map((veh) => ({
          protocol: '',
          veiculo:
            formatVehicleIdentification(toVehicleIdentification(veh)) ||
            veh.model.trim() ||
            'Veículo',
          pecasLista: collectValidPartsForVehicle(veh).map((p) => {
            const prefix = p.itemType === 'service' ? '[Serviço] ' : '';
            const note = p.techNote ? ` — ${p.techNote}` : '';
            return `${prefix}${p.description}${note} (Qtd: ${p.quantity})`;
          }),
        })),
      });
    }

    const primaryParts = collectValidPartsForVehicle(activeVehicle);
    return buildDirectQuoteWhatsAppUrl({
      modelo: activeVehicle.engine.trim()
        ? `${activeVehicle.model.trim()} · Motor ${activeVehicle.engine.trim()}`
        : activeVehicle.model.trim(),
      ano: activeVehicle.year.trim(),
      peca:
        primaryParts.map((p) => `${p.description} (Qtd: ${p.quantity})`).join(' | ') ||
        activeVehicle.partDescription,
      pecasLista: primaryParts.map((p) => `${p.description} (Qtd: ${p.quantity})`),
    });
  };

  const resetFormAfterSuccess = () => {
    formStartedRef.current = false;
    setCustomerName('');
    setPhone('');
    setCustomerCity('');
    setShowCopyMenu(false);
    setActiveVehicleIndex(0);
    setVehicles([createVehicleEntry()]);
    onUpdateVehicleInfo({ model: '', engine: '', year: '', plate: '', chassis: '' });
  };

  const handleDownloadOrderPdf = async (order: OrderRecord) => {
    if (exportingPdf) return;
    setExportingPdf(true);
    try {
      const { createOrderPdfPayload, exportQuoteToPdf } = await import(
        '../utils/pdfExport'
      );
      const filename = await exportQuoteToPdf(createOrderPdfPayload(order));
      onToast(`Resumo em PDF baixado (${filename}).`);
    } catch {
      onToast('Não foi possível gerar o PDF agora.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleRetryPendingQuote = async () => {
    if (!submittedQuote || retryingSync || inFlightRef.current) return;
    inFlightRef.current = true;
    setRetryingSync(true);
    setLiveDeliveryStage('processing');
    setNetworkError('');

    try {
      const outcome = await dataSync.retryPendingQuote(
        submittedQuote.docId,
        (stage) => setLiveDeliveryStage(stage),
        submittedQuote.order
      );
      const confirmed =
        outcome.persistedInDatabase === true && outcome.deliveryStage === 'confirmed_db';

      setSubmittedQuote({
        docId: outcome.requestId,
        order: outcome.order,
        syncState: outcome.syncState,
        deliveryStage: outcome.deliveryStage,
        persistedInDatabase: confirmed,
        confirmedAt: outcome.confirmedAt,
        followUpWhatsappUrl: outcome.followUpWhatsappUrl,
        pecaResumo: outcome.pecaSolicitada,
        isBatch: outcome.isBatch,
        batchId: outcome.batchId,
        batchCode: outcome.batchCode,
        batchTotal: outcome.batchTotal,
        batchEntries: outcome.batchEntries,
        errorCode: outcome.errorCode,
        errorMessage: outcome.errorMessage,
      });

      if (confirmed) {
        trackFunnelEvent('quote_submit_confirmed', {
          source: 'site_form_retry',
          channel: 'site_form',
          segment: activeSegment?.title,
          itemsCount: outcome.order.items.length,
          hasVehicleDetails: Boolean(outcome.order.vehicle),
          deliveryStage: 'confirmed_db',
          deduplicated: Boolean(outcome.deduplicated),
        });
        resetFormAfterSuccess();
        onToast(`Recebemos seu pedido ${outcome.protocol}! Nossa equipe já está cotando.`);
      } else {
        const fallbackMsg =
          outcome.errorMessage ||
          'Ainda não conseguimos concluir o envio pelo site. Seus dados continuam salvos — envie direto pelo WhatsApp para agilizar.';
        trackFunnelEvent('quote_submit_error', {
          source: 'site_form_retry',
          channel: 'site_form',
          deliveryStage: outcome.deliveryStage,
          errorCategory: classifyQuoteErrorCategory(
            outcome.errorMessage,
            outcome.deliveryStage
          ),
        });
        setNetworkError(fallbackMsg);
        onToast('Não foi possível reenviar agora. Você pode enviar direto no WhatsApp.');
      }
    } catch (err) {
      setLiveDeliveryStage('failed');
      const msg =
        err instanceof QuoteSecurityError
          ? err.message
          : 'Não foi possível concluir o envio agora. Seus dados foram mantidos — tente novamente ou envie pelo WhatsApp.';
      trackFunnelEvent('quote_submit_error', {
        source: 'site_form_retry',
        channel: 'site_form',
        deliveryStage: 'failed',
        errorCategory: classifyQuoteErrorCategory(msg, 'failed'),
      });
      setNetworkError(msg);
      onToast(msg);
    } finally {
      inFlightRef.current = false;
      setRetryingSync(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || inFlightRef.current) return;

    setNameError('');
    setPhoneError('');
    setVehicleError('');
    setPartError('');
    setNetworkError('');

    const cleanNome = customerName.trim();
    const cleanPhone = phone.trim();

    if (cleanNome.length < 2) {
      setNameError('Informe seu nome ou o nome da sua empresa.');
      trackFunnelEvent('quote_submit_error', {
        source: 'site_form_validation',
        channel: 'site_form',
        errorCategory: 'validation_error',
      });
      onToast('Preencha seu nome ou empresa.');
      document.getElementById('section-customer')?.focus();
      return;
    }

    if (!validatePhone(cleanPhone)) {
      setPhoneError('Informe um WhatsApp válido com DDD (ex.: 71 98397-8870).');
      trackFunnelEvent('quote_submit_error', {
        source: 'site_form_validation',
        channel: 'site_form',
        errorCategory: 'validation_error',
      });
      onToast('Verifique o WhatsApp com DDD.');
      document.getElementById('section-phone')?.focus();
      return;
    }

    // Validate every vehicle in the order
    for (let i = 0; i < vehicles.length; i += 1) {
      const veh = vehicles[i];
      const labelPrefix = vehicles.length >= 2 ? `Veículo ${i + 1}: ` : '';

      if (!veh.model.trim() || !veh.year.trim()) {
        setActiveVehicleIndex(i);
        setVehicleError(
          `${labelPrefix}Informe a marca/modelo do veículo ou máquina e o ano para conferirmos a peça certa.`
        );
        trackFunnelEvent('quote_submit_error', {
          source: 'site_form_validation',
          channel: 'site_form',
          errorCategory: 'validation_error',
        });
        onToast(`${labelPrefix}Informe o modelo e o ano.`);
        const missingFieldId = !veh.model.trim()
          ? 'section-vehicle-model'
          : 'section-vehicle-year';
        window.setTimeout(() => {
          document.getElementById(missingFieldId)?.focus();
        }, 60);
        return;
      }

      const validParts = collectValidPartsForVehicle(veh);
      if (validParts.length === 0 || validParts[0].description.length < 2) {
        setActiveVehicleIndex(i);
        setPartError(
          `${labelPrefix}Descreva ao menos uma peça ou serviço (nome, medida ou código original).`
        );
        trackFunnelEvent('quote_submit_error', {
          source: 'site_form_validation',
          channel: 'site_form',
          errorCategory: 'validation_error',
        });
        onToast(`${labelPrefix}Descreva a peça ou serviço desejado.`);
        window.setTimeout(() => {
          document.getElementById('section-notes')?.focus();
        }, 60);
        return;
      }
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setLiveDeliveryStage('processing');

    const segmentNote = activeSegment ? `Segmento: ${activeSegment.title}` : '';
    const preparedVehicleBundles = vehicles.map((veh) => {
      const validParts = collectValidPartsForVehicle(veh);
      return {
        vehicleInfo: toVehicleIdentification(veh),
        items: validParts.map((item) => ({
          sku: 'SOB-DEMANDA',
          name: item.description.slice(0, 200),
          ...(item.techNote ? { description: item.techNote.slice(0, 500) } : {}),
          itemType: item.itemType,
          quantity: item.quantity,
          manual: true,
          demo: false,
        })),
        notes: segmentNote,
      };
    });

    const totalItemsCount = preparedVehicleBundles.reduce(
      (sum, bundle) => sum + bundle.items.length,
      0
    );

    try {
      const primaryBundle = preparedVehicleBundles[0];
      const outcome = await dataSync.processQuoteTransaction({
        customer: {
          name: cleanNome,
          phone: cleanPhone,
          city: customerCity.trim() || 'Atendimento Nacional',
        },
        vehicleInfo: primaryBundle.vehicleInfo,
        items: primaryBundle.items,
        segmento: activeSegment?.title || '',
        notes: primaryBundle.notes,
        ...(preparedVehicleBundles.length >= 2
          ? { vehicles: preparedVehicleBundles }
          : {}),
        honeypot,
        onStageChange: (stage) => setLiveDeliveryStage(stage),
      });

      const confirmed =
        outcome.persistedInDatabase === true && outcome.deliveryStage === 'confirmed_db';

      setWhatsappOpenedForDocId(null);
      setSubmittedQuote({
        docId: outcome.requestId,
        order: outcome.order,
        syncState: outcome.syncState,
        deliveryStage: outcome.deliveryStage,
        persistedInDatabase: confirmed,
        confirmedAt: outcome.confirmedAt,
        followUpWhatsappUrl: outcome.followUpWhatsappUrl,
        pecaResumo: outcome.pecaSolicitada,
        isBatch: outcome.isBatch,
        batchId: outcome.batchId,
        batchCode: outcome.batchCode,
        batchTotal: outcome.batchTotal,
        batchEntries: outcome.batchEntries,
        errorCode: outcome.errorCode,
        errorMessage: outcome.errorMessage,
      });

      if (confirmed) {
        trackFunnelEvent('quote_submit_confirmed', {
          source: 'site_form_submit',
          channel: 'site_form',
          segment: activeSegment?.title,
          itemsCount: totalItemsCount,
          hasVehicleDetails: true,
          deliveryStage: 'confirmed_db',
          deduplicated: Boolean(outcome.deduplicated),
        });

        resetFormAfterSuccess();
        onToast(
          outcome.isBatch && outcome.batchTotal
            ? `Lote ${outcome.batchCode || outcome.protocol} recebido (${outcome.batchTotal} veículos)! Nossa equipe já está cotando.`
            : `Recebemos seu pedido ${outcome.protocol}! Nossa equipe já está cotando.`
        );
        window.setTimeout(() => {
          resultCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 80);
      } else {
        trackFunnelEvent('quote_submit_error', {
          source: 'site_form_submit',
          channel: 'site_form',
          segment: activeSegment?.title,
          itemsCount: totalItemsCount,
          deliveryStage: outcome.deliveryStage,
          errorCategory: classifyQuoteErrorCategory(
            outcome.errorMessage,
            outcome.deliveryStage
          ),
        });
        setNetworkError(
          outcome.errorMessage ||
            'Não conseguimos concluir o envio pelo site neste instante, mas mantivemos seus dados preenchidos. Tente novamente ou envie o resumo pronto no WhatsApp.'
        );
        onToast('Envio indisponível agora. Você pode enviar direto no WhatsApp.');
      }
    } catch (err) {
      setLiveDeliveryStage('failed');
      const errMsg =
        err instanceof QuoteSecurityError
          ? err.message
          : 'Não foi possível enviar pelo site agora. Seus dados foram mantidos — tente novamente ou envie direto no WhatsApp.';
      trackFunnelEvent('quote_submit_error', {
        source: 'site_form_submit',
        channel: 'site_form',
        segment: activeSegment?.title,
        itemsCount: totalItemsCount,
        deliveryStage: 'failed',
        errorCategory: classifyQuoteErrorCategory(errMsg, 'failed'),
      });
      setNetworkError(errMsg);
      onToast(errMsg);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <section
      id="catalogo"
      aria-labelledby="quote-section-title"
      className="py-14 sm:py-16 lg:py-20 bg-white scroll-mt-16 sm:scroll-mt-20"
    >
      <ScrollReveal variant="fade" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* Left Column: Direct & Minimal Commercial Guidance */}
          <div className="lg:col-span-4 lg:sticky lg:top-28">
            <ScrollReveal variant="fade-up" className="space-y-5">
              <div className="space-y-2.5">
                <p className="text-sm font-semibold text-[#ea580c]">
                  Orçamento rápido
                </p>
                <h2
                  id="quote-section-title"
                  className="font-display text-3xl sm:text-4xl font-bold text-slate-950 leading-tight text-balance"
                >
                  Peça sua cotação sem complicação
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  Informe veículo, motor e peça. Precisa cotar vários veículos?
                  Envie todos juntos no mesmo pedido.
                </p>
              </div>

              <div className="pt-4 border-t border-slate-200 space-y-2.5 text-xs sm:text-sm text-slate-600">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[#ea580c] shrink-0" aria-hidden="true" />
                  <span>NF-e e garantia legal de 90 dias.</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Clock className="w-4 h-4 text-[#ea580c] shrink-0" aria-hidden="true" />
                  <span>Seg. a Sex., das 08:00 às 18:00.</span>
                </div>
              </div>

              {/* Compact Direct WhatsApp Alternative + Live Business Hours */}
              <div className="p-4 sm:p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div
                  data-testid="business-hours-status"
                  data-open={businessHours.isOpen ? 'true' : 'false'}
                  className="pb-2 border-b border-slate-200/80 space-y-0.5"
                >
                  <p
                    className={`text-xs font-semibold ${
                      businessHours.isOpen ? 'text-emerald-800' : 'text-amber-800'
                    }`}
                  >
                    {businessHours.label}
                  </p>
                  <p className="text-xs text-slate-600 leading-snug">
                    {businessHours.detail}
                  </p>
                </div>

                <p className="text-sm font-semibold text-slate-900">
                  Prefere mandar foto ou áudio da peça?
                </p>
                <a
                  href={buildDirectQuoteWhatsAppUrl('Card Lateral - Orçamento')}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="sidecard-whatsapp-cta"
                  onClick={() =>
                    trackFunnelEvent('whatsapp_click', {
                      source: 'sidecard_whatsapp',
                      channel: 'whatsapp',
                    })
                  }
                  className="group w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-[#15803d] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Falar no WhatsApp</span>
                  <ArrowUpRight className="w-4 h-4 shrink-0 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" aria-hidden="true" />
                </a>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span className="font-mono whitespace-nowrap">{WHATSAPP_DISPLAY}</span>
                  <a
                    href="tel:+557189521165"
                    className="inline-flex items-center gap-1 hover:text-slate-900 font-mono whitespace-nowrap"
                  >
                    <Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{SECONDARY_PHONE_DISPLAY}</span>
                  </a>
                </div>
              </div>
            </ScrollReveal>
          </div>

          {/* Right Column: Clean Mobile-Friendly Multi-Vehicle Quote Form */}
          <ScrollReveal variant="fade-up" delayMs={75} className="lg:col-span-8">
            <div
              data-testid="quote-form-card"
              data-segment-pulsing={String(isSegmentPulsing)}
              className={`rounded-2xl bg-white border shadow-sm p-5 sm:p-7 space-y-5 transition-all duration-300 ${
                isSegmentPulsing
                  ? 'border-[#ea580c] ring-4 ring-[#ea580c]/20 shadow-md'
                  : 'border-slate-200'
              }`}
            >
              {/* Interactive Live WhatsApp Dispatch & Protocol Indicator */}
              {(() => {
                const isTrackerConfirmed =
                  submittedQuote?.persistedInDatabase === true &&
                  submittedQuote?.deliveryStage === 'confirmed_db';
                const isTrackerBatch =
                  Boolean(submittedQuote?.isBatch) &&
                  Array.isArray(submittedQuote?.batchEntries) &&
                  (submittedQuote?.batchEntries?.length ?? 0) >= 2;
                const trackerProtocol = submittedQuote
                  ? isTrackerConfirmed
                    ? isTrackerBatch
                      ? submittedQuote.batchCode || submittedQuote.order.protocol
                      : submittedQuote.order.protocol
                    : 'Aguardando código'
                  : '';
                const completedStepCount =
                  Number(progressState.contactDone) +
                  Number(progressState.vehiclesDone) +
                  Number(progressState.partsDone);
                const nextMissingStepLabel = !progressState.contactDone
                  ? 'Contato'
                  : !progressState.vehiclesDone
                    ? 'Veículo'
                    : 'Peças';

                const focusNextMissingField = () => {
                  if (customerName.trim().length < 2) {
                    document.getElementById('section-customer')?.focus();
                    return;
                  }
                  if (!validatePhone(phone.trim())) {
                    document.getElementById('section-phone')?.focus();
                    return;
                  }
                  if (!activeVehicle.model.trim()) {
                    document.getElementById('section-vehicle-model')?.focus();
                    return;
                  }
                  if (!activeVehicle.year.trim()) {
                    document.getElementById('section-vehicle-year')?.focus();
                    return;
                  }
                  document.getElementById('section-part')?.focus();
                };

                return (
                  <QuoteStatusTracker
                    submitting={submitting}
                    liveDeliveryStage={liveDeliveryStage}
                    isFormReady={
                      progressState.contactDone &&
                      progressState.vehiclesDone &&
                      progressState.partsDone
                    }
                    completedStepCount={completedStepCount}
                    nextMissingStepLabel={nextMissingStepLabel}
                    onFocusNextMissingField={focusNextMissingField}
                    submitted={
                      submittedQuote
                        ? {
                            docId: submittedQuote.docId,
                            protocol: trackerProtocol,
                            isConfirmed: isTrackerConfirmed,
                            isBatch: isTrackerBatch,
                            vehicleCount: submittedQuote.batchEntries?.length ?? 1,
                            followUpWhatsappUrl: submittedQuote.followUpWhatsappUrl,
                          }
                        : null
                    }
                    whatsappOpened={
                      Boolean(submittedQuote) &&
                      whatsappOpenedForDocId === submittedQuote?.docId
                    }
                    copiedProtocol={copiedProtocol}
                    retryingSync={retryingSync}
                    onCopyProtocol={handleCopyProtocol}
                    onOpenWhatsApp={(source) => {
                      if (!submittedQuote) return;
                      setWhatsappOpenedForDocId(submittedQuote.docId);
                      trackFunnelEvent('whatsapp_click', {
                        source,
                        channel: 'whatsapp',
                        deliveryStage: submittedQuote.deliveryStage,
                      });
                    }}
                    onRetrySync={handleRetryPendingQuote}
                  />
                );
              })()}

              {/* Post-Submit Confirmation / Honest Fallback Card */}
              <AnimatePresence mode="wait">
                {submittedQuote && (() => {
                  const isConfirmed =
                    submittedQuote.persistedInDatabase === true &&
                    submittedQuote.deliveryStage === 'confirmed_db';
                  const isBatchResult =
                    Boolean(submittedQuote.isBatch) &&
                    Array.isArray(submittedQuote.batchEntries) &&
                    submittedQuote.batchEntries.length >= 2;
                  const batchDisplayCode = isConfirmed
                    ? submittedQuote.batchCode || submittedQuote.order.protocol
                    : 'Aguardando código';

                  return (
                    <motion.div
                      key={`result-${submittedQuote.docId}-${submittedQuote.deliveryStage}`}
                      ref={resultCardRef}
                      id="section-order-result"
                      data-testid="section-quote-success"
                      data-sync-state={submittedQuote.syncState}
                      data-delivery-stage={submittedQuote.deliveryStage}
                      data-persisted-db={String(isConfirmed)}
                      data-is-batch={String(isBatchResult)}
                      role="status"
                      aria-live="polite"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.25 }}
                      className={`rounded-xl p-5 sm:p-6 border space-y-4 ${
                        isConfirmed
                          ? 'bg-emerald-50/70 border-emerald-300'
                          : 'bg-amber-50/80 border-amber-300'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        {isConfirmed ? (
                          <motion.div
                            initial={{ scale: 0.5, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            transition={{ type: 'spring', stiffness: 420, damping: 22 }}
                            className="shrink-0 mt-0.5"
                          >
                            <CheckCircle2
                              className="w-6 h-6 text-emerald-700"
                              aria-hidden="true"
                            />
                          </motion.div>
                        ) : (
                          <AlertTriangle
                            className="w-6 h-6 text-amber-700 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                        )}
                        <div className="space-y-1.5">
                          <h3
                            className={`font-display text-xl sm:text-2xl font-bold leading-snug ${
                              isConfirmed ? 'text-emerald-950' : 'text-amber-950'
                            }`}
                          >
                            {isConfirmed
                              ? isBatchResult
                                ? `Recebemos seu lote ${batchDisplayCode} com ${submittedQuote.batchEntries!.length} veículos!`
                                : `Recebemos seu pedido ${submittedQuote.order.protocol}! Nossa equipe já está cotando.`
                              : 'Seu resumo está pronto para envio'}
                          </h3>
                          <p className="text-sm text-slate-700 leading-relaxed">
                            {isConfirmed ? (
                              <>
                                Obrigado, <strong>{submittedQuote.order.customer.name}</strong>.
                                {isBatchResult
                                  ? ' Registramos 1 orçamento separado por veículo e vamos retornar no seu WhatsApp '
                                  : ' Já registramos sua solicitação e vamos retornar no seu WhatsApp '}
                                <span className="font-mono font-medium">
                                  {submittedQuote.order.customer.phone}
                                </span>
                                . Clique abaixo para acompanhar direto no WhatsApp.
                              </>
                            ) : (
                              <>
                                Olá, <strong>{submittedQuote.order.customer.name}</strong>. Não
                                conseguimos finalizar o envio automático pelo site agora, mas seu
                                pedido não foi perdido. Tente reenviar ou clique no botão verde
                                para mandar o resumo pronto direto no WhatsApp.
                              </>
                            )}
                          </p>
                        </div>
                      </div>

                      {/* Clean Order Summary (Single or Batch) */}
                      <div className="rounded-lg bg-white/95 border border-slate-200/80 p-4 text-sm text-slate-700 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="text-slate-500">
                              {isBatchResult ? 'Código do Lote: ' : 'Protocolo: '}
                            </span>
                            <span
                              data-testid="section-quote-protocol"
                              className="font-mono font-semibold text-slate-950"
                            >
                              {isBatchResult
                                ? batchDisplayCode
                                : isConfirmed
                                  ? submittedQuote.order.protocol
                                  : 'Aguardando código'}
                            </span>
                          </div>

                          {isConfirmed && (
                            <button
                              type="button"
                              data-testid="copy-protocol-btn"
                              onClick={() =>
                                handleCopyProtocol(
                                  isBatchResult
                                    ? batchDisplayCode
                                    : submittedQuote.order.protocol
                                )
                              }
                              className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-white hover:border-[#ea580c] text-xs font-semibold text-slate-700 hover:text-[#9a3412] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {copiedProtocol ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                                  <span className="text-emerald-800">Copiado</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>Copiar protocolo</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>

                        {isBatchResult && submittedQuote.batchEntries ? (
                          <ul
                            data-testid="batch-result-vehicles-list"
                            className="divide-y divide-slate-100 border-t border-slate-100 pt-2 space-y-2"
                          >
                            {submittedQuote.batchEntries.map((entry) => (
                              <li key={entry.requestId} className="pt-2 first:pt-0 space-y-0.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-950">
                                    Veículo {entry.batchIndex}: {entry.vehicleSummary}
                                  </span>
                                  <span className="font-mono text-xs font-semibold text-emerald-800">
                                    {isConfirmed && entry.protocol
                                      ? entry.protocol
                                      : 'Aguardando código'}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-600 leading-relaxed">
                                  {entry.itemsList.join(' · ')}
                                </p>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <>
                            <div>
                              <span className="text-slate-500">Veículo / Máquina: </span>
                              <span className="font-medium text-slate-900">
                                {submittedQuote.order.vehicle}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500">Peça(s): </span>
                              <span className="font-medium text-slate-900">
                                {submittedQuote.pecaResumo}
                              </span>
                            </div>
                          </>
                        )}
                      </div>

                      {!isConfirmed && (submittedQuote.errorMessage || submittedQuote.errorCode) && (
                        <div
                          data-testid="quote-diagnostic-detail"
                          className="rounded-lg bg-amber-100/80 border border-amber-300 px-3.5 py-2.5 text-xs text-amber-950 space-y-1"
                        >
                          <div className="font-semibold flex flex-wrap items-center gap-1.5">
                            <span>Diagnóstico da recusa/falha:</span>
                            {submittedQuote.errorCode && (
                              <span className="font-mono px-1.5 py-0.5 rounded bg-amber-200/80 text-[11px]">
                                {submittedQuote.errorCode}
                              </span>
                            )}
                          </div>
                          {submittedQuote.errorMessage && (
                            <p className="font-mono text-[11px] leading-relaxed break-words text-amber-900">
                              {submittedQuote.errorMessage}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Prominent WhatsApp CTA + Discreet PDF Download */}
                      <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 pt-1">
                        <a
                          href={submittedQuote.followUpWhatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="section-followup-whatsapp-link"
                          onClick={() => {
                            setWhatsappOpenedForDocId(submittedQuote.docId);
                            trackFunnelEvent('whatsapp_click', {
                              source: isConfirmed
                                ? 'site_form_confirmed_followup'
                                : 'site_form_pending_followup',
                              channel: 'whatsapp',
                              deliveryStage: submittedQuote.deliveryStage,
                            });
                          }}
                          className="min-h-[48px] px-5 py-3 rounded-lg bg-[#15803d] hover:bg-[#166534] text-white text-sm sm:text-base font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                        >
                          <MessageSquare className="w-5 h-5 shrink-0" aria-hidden="true" />
                          <span>
                            {isConfirmed
                              ? 'Acompanhar no WhatsApp'
                              : 'Enviar resumo agora no WhatsApp'}
                          </span>
                          <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                        </a>

                        {!isConfirmed && (
                          <button
                            type="button"
                            data-testid="retry-pending-quote-btn"
                            disabled={retryingSync}
                            aria-busy={retryingSync}
                            onClick={handleRetryPendingQuote}
                            className="relative overflow-hidden min-h-[46px] px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-85 disabled:cursor-wait text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                          >
                            {retryingSync && (
                              <span
                                aria-hidden="true"
                                className="quote-btn-progress pointer-events-none absolute bottom-0 left-0 h-[3px] w-2/5 rounded-full bg-orange-400/90"
                              />
                            )}
                            <RefreshCw
                              className={`w-4 h-4 shrink-0 ${retryingSync ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            <span>
                              {retryingSync ? 'Reenviando solicitação...' : 'Tentar enviar novamente'}
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          data-testid="copy-quote-summary-btn"
                          onClick={() =>
                            handleCopyOrderSummary(submittedQuote.order, {
                              isConfirmed,
                              batchCode: submittedQuote.batchCode,
                              batchEntries: submittedQuote.batchEntries,
                            })
                          }
                          className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:border-[#ea580c] hover:text-[#ea580c] text-sm font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          {copiedSummaryId === submittedQuote.order.id ? (
                            <>
                              <Check className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                              <span className="text-emerald-800">Resumo copiado</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
                              <span>Copiar resumo</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={exportingPdf}
                          aria-busy={exportingPdf}
                          onClick={() => handleDownloadOrderPdf(submittedQuote.order)}
                          className="min-h-[44px] px-3 py-2 text-sm font-medium text-slate-600 hover:text-slate-950 disabled:opacity-70 disabled:cursor-wait inline-flex items-center justify-center gap-1.5 underline underline-offset-4 transition-colors cursor-pointer"
                        >
                          {exportingPdf ? (
                            <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#ea580c]" aria-hidden="true" />
                          ) : (
                            <FileDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                          )}
                          <span>{exportingPdf ? 'Gerando PDF...' : 'Baixar pedido em PDF'}</span>
                        </button>
                      </div>
                    </motion.div>
                  );
                })()}
              </AnimatePresence>

              {/* Friendly Error Alert when submission fails */}
              {networkError && !submittedQuote && (
                <div
                  role="alert"
                  data-testid="section-quote-error"
                  data-delivery-stage={liveDeliveryStage || 'failed'}
                  className="rounded-xl p-4 sm:p-5 bg-red-50 border border-red-200 space-y-3 text-red-950"
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle
                      className="w-5 h-5 text-red-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <p className="text-sm leading-relaxed">{networkError}</p>
                  </div>
                  <a
                    href={buildErrorFallbackWhatsAppUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="section-error-whatsapp-cta"
                    onClick={() =>
                      trackFunnelEvent('whatsapp_click', {
                        source: 'site_form_error_fallback',
                        channel: 'whatsapp',
                        deliveryStage: liveDeliveryStage || 'failed',
                      })
                    }
                    className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2.5 rounded-lg bg-[#15803d] hover:bg-[#166534] text-white text-sm font-semibold transition-colors"
                  >
                    <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Enviar direto no WhatsApp</span>
                    <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </a>
                </div>
              )}

              {/* Improvement 1: Local Recent Quotes History (only shown when browser has saved quotes) */}
              {recentOrders.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70">
                  <button
                    type="button"
                    data-testid="recent-quotes-toggle"
                    aria-expanded={showRecentOrders}
                    aria-controls="recent-quotes-panel"
                    onClick={() => setShowRecentOrders((prev) => !prev)}
                    className="w-full min-h-[42px] px-3.5 py-2 flex items-center justify-between gap-2 text-left text-xs sm:text-sm font-semibold text-slate-700 hover:text-[#ea580c] transition-colors cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <History className="w-4 h-4 text-[#ea580c] shrink-0" aria-hidden="true" />
                      <span>Meus últimos orçamentos ({recentOrders.length})</span>
                    </span>
                    {showRecentOrders ? (
                      <ChevronUp className="w-4 h-4 shrink-0 text-slate-400" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4 shrink-0 text-slate-400" aria-hidden="true" />
                    )}
                  </button>

                  <AnimatePresence initial={false}>
                    {showRecentOrders && (
                      <motion.div
                        id="recent-quotes-panel"
                        data-testid="recent-quotes-panel"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.18 }}
                        className="overflow-hidden border-t border-slate-200"
                      >
                        <div className="p-3 space-y-2 max-h-72 overflow-y-auto">
                          {recentOrders.map((order) => {
                            const displayCode = order.batchCode || order.protocol;
                            const dateStr = (() => {
                              try {
                                return new Date(order.createdAt).toLocaleDateString('pt-BR', {
                                  day: '2-digit',
                                  month: '2-digit',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                });
                              } catch {
                                return '';
                              }
                            })();
                            const isSynced =
                              order.deliveryStage === 'confirmed_db' ||
                              order.cloudState === 'synced';

                            return (
                              <div
                                key={order.id}
                                className="rounded-lg bg-white border border-slate-200 p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <span className="font-mono text-xs font-bold text-slate-900">
                                      {displayCode}
                                    </span>
                                    <span
                                      className={`text-[11px] font-medium ${
                                        isSynced ? 'text-emerald-700' : 'text-amber-700'
                                      }`}
                                    >
                                      {isSynced ? 'Recebido' : 'Pendente'}
                                    </span>
                                    {dateStr && (
                                      <span className="text-[11px] text-slate-400">
                                        {dateStr}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-slate-700 truncate">
                                    {order.vehicle} · {order.pecaSolicitada || `${order.items.length} item(ns)`}
                                  </p>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleDuplicateRecentOrder(order)}
                                    className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-orange-50 hover:border-[#ea580c] text-xs font-semibold text-slate-700 hover:text-[#9a3412] inline-flex items-center gap-1 transition-colors cursor-pointer"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Duplicar</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid="recent-copy-summary-btn"
                                    onClick={() => handleCopyOrderSummary(order)}
                                    className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 transition-colors cursor-pointer"
                                  >
                                    {copiedSummaryId === order.id ? (
                                      <>
                                        <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                                        <span className="text-emerald-800">Copiado</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                        <span>Copiar</span>
                                      </>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={exportingPdf}
                                    onClick={() => handleDownloadOrderPdf(order)}
                                    className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>PDF</span>
                                  </button>
                                  <a
                                    href={buildRecentOrderWhatsAppUrl(order)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="min-h-[34px] px-2.5 py-1 rounded-md bg-[#15803d] hover:bg-[#166534] text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors"
                                  >
                                    <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>WhatsApp</span>
                                  </a>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Subtle 3-Step Visual Progress Indicator */}
              <div
                data-testid="quote-form-progress"
                aria-label="Etapas do preenchimento do orçamento"
                className="grid grid-cols-3 gap-2 pb-3 border-b border-slate-100"
              >
                {[
                  {
                    step: 1,
                    label: 'Contato',
                    done: progressState.contactDone,
                    active: !progressState.contactDone,
                  },
                  {
                    step: 2,
                    label: isMultiVehicle ? `Veículos (${vehicles.length})` : 'Veículo',
                    done: progressState.vehiclesDone,
                    active: progressState.contactDone && !progressState.vehiclesDone,
                  },
                  {
                    step: 3,
                    label: 'Peças',
                    done: progressState.partsDone,
                    active:
                      progressState.contactDone &&
                      progressState.vehiclesDone &&
                      !progressState.partsDone,
                  },
                ].map((stage) => (
                  <div
                    key={stage.step}
                    className="flex items-center gap-2 min-w-0"
                  >
                    <span
                      className={`w-5 h-5 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0 transition-colors ${
                        stage.done
                          ? 'bg-emerald-600 text-white'
                          : stage.active
                            ? 'bg-[#ea580c] text-white'
                            : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {stage.done ? (
                        <Check className="w-3 h-3" aria-hidden="true" />
                      ) : (
                        stage.step
                      )}
                    </span>
                    <span
                      className={`text-xs sm:text-sm font-medium truncate transition-colors ${
                        stage.done
                          ? 'text-emerald-800'
                          : stage.active
                            ? 'text-slate-950 font-semibold'
                            : 'text-slate-500'
                      }`}
                    >
                      {stage.label}
                    </span>
                  </div>
                ))}
              </div>

              {/* Compact Segment Selection Bar (synced with Segment Cards) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Segmento (opcional)
                  </span>
                  {activeSegment && (
                    <button
                      type="button"
                      onClick={() => onSelectSegment(null)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-900 underline underline-offset-4 cursor-pointer"
                    >
                      Limpar
                    </button>
                  )}
                </div>
                <div
                  role="group"
                  aria-label="Selecionar segmento de aplicação"
                  className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
                >
                  {QUOTE_SEGMENTS.map((seg) => {
                    const isSelected = selectedSegmentId === seg.id;
                    return (
                      <button
                        key={seg.id}
                        type="button"
                        aria-pressed={isSelected}
                        data-testid={`form-segment-${seg.id}`}
                        onClick={() => {
                          markFormStarted('site_form_segment_selector');
                          onSelectSegment(isSelected ? null : seg.id);
                        }}
                        className={`min-h-[38px] px-2.5 py-2 rounded-lg border text-left text-xs font-medium transition-colors cursor-pointer truncate ${
                          isSelected
                            ? 'bg-orange-50 border-[#ea580c] text-[#9a3412] font-semibold'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-100/70'
                        }`}
                      >
                        {seg.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Main Form */}
              <form
                id="main-quote-form"
                data-testid="on-demand-quote-section-form"
                onFocus={() => markFormStarted('site_form_focus')}
                onSubmit={handleSubmit}
                noValidate
                className="space-y-5"
              >
                {/* Anti-bot Honeypot Field */}
                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="section-company-website">Website</label>
                  <input
                    id="section-company-website"
                    name="companyWebsite"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                {/* Contact Row (Filled ONCE and shared by all vehicles) */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                  <div className="sm:col-span-5 space-y-1.5">
                    <label
                      htmlFor="section-customer"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Nome ou Empresa <span className="text-[#ea580c]">*</span>
                    </label>
                    <input
                      id="section-customer"
                      name="customer"
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      autoComplete="name"
                      aria-invalid={Boolean(nameError)}
                      aria-describedby={nameError ? 'section-customer-error' : undefined}
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        if (nameError) setNameError('');
                      }}
                      placeholder="Ex.: João Silva ou Oficina Central"
                      className="w-full min-h-[46px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-base sm:text-sm text-slate-950 placeholder:text-slate-400 focus:border-[#ea580c] focus:ring-2 focus:ring-[#ea580c]/20 focus:outline-none transition-colors"
                    />
                    {nameError && (
                      <p
                        id="section-customer-error"
                        role="alert"
                        className="text-xs font-medium text-red-600"
                      >
                        {nameError}
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-4 space-y-1.5">
                    <label
                      htmlFor="section-phone"
                      className="block text-sm font-medium text-slate-800"
                    >
                      WhatsApp com DDD <span className="text-[#ea580c]">*</span>
                    </label>
                    <input
                      id="section-phone"
                      name="phone"
                      type="tel"
                      inputMode="tel"
                      required
                      maxLength={22}
                      autoComplete="tel"
                      aria-invalid={Boolean(phoneError)}
                      aria-describedby={phoneError ? 'section-phone-error' : undefined}
                      value={phone}
                      onChange={(e) => {
                        setPhone(formatBrazilianPhoneInput(e.target.value));
                        if (phoneError) setPhoneError('');
                      }}
                      placeholder="(71) 98397-8870"
                      className="w-full min-h-[46px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-base sm:text-sm text-slate-950 placeholder:text-slate-400 focus:border-[#ea580c] focus:ring-2 focus:ring-[#ea580c]/20 focus:outline-none transition-colors"
                    />
                    {phoneError && (
                      <p
                        id="section-phone-error"
                        role="alert"
                        className="text-xs font-medium text-red-600"
                      >
                        {phoneError}
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-3 space-y-1.5">
                    <label
                      htmlFor="section-city"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Cidade / UF{' '}
                      <span className="text-xs font-normal text-slate-400">(opcional)</span>
                    </label>
                    <input
                      id="section-city"
                      name="city"
                      type="text"
                      maxLength={100}
                      autoComplete="address-level2"
                      value={customerCity}
                      onChange={(e) => setCustomerCity(e.target.value)}
                      placeholder="Ex.: Salvador / BA"
                      className="w-full min-h-[46px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-base sm:text-sm text-slate-950 placeholder:text-slate-400 focus:border-[#ea580c] focus:ring-2 focus:ring-[#ea580c]/20 focus:outline-none transition-colors"
                    />
                  </div>
                </div>

                {/* Vehicle(s) Workspace */}
                <div className="space-y-4 pt-2 border-t border-slate-100">
                  {/* Compact Multi-Vehicle Tabs (Only displayed when 2+ vehicles exist) */}
                  {isMultiVehicle && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Veículos neste pedido ({vehicles.length})
                        </span>
                        <span className="text-xs text-slate-500">
                          Dados de contato acima valem para todos os veículos
                        </span>
                      </div>
                      <div
                        role="tablist"
                        aria-label="Veículos neste pedido"
                        data-testid="vehicle-tabs-bar"
                        className="flex items-center gap-2 overflow-x-auto pb-1"
                      >
                        {vehicles.map((veh, idx) => {
                          const isSelected = idx === safeActiveIndex;
                          const itemCount = countDraftItemsForVehicle(veh);
                          const tabTitle = veh.model.trim() || `Veículo ${idx + 1}`;
                          return (
                            <div
                              key={veh.id}
                              className={`inline-flex items-center rounded-lg border shrink-0 transition-colors ${
                                isSelected
                                  ? 'bg-orange-50 border-[#ea580c] text-[#9a3412]'
                                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                              }`}
                            >
                              <button
                                type="button"
                                role="tab"
                                aria-selected={isSelected}
                                data-testid={`vehicle-tab-${idx}`}
                                onClick={() => {
                                  setActiveVehicleIndex(idx);
                                  setShowCopyMenu(false);
                                }}
                                className="min-h-[40px] pl-3 pr-2 py-1.5 text-left inline-flex items-center gap-2 cursor-pointer"
                              >
                                <Truck
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    isSelected ? 'text-[#ea580c]' : 'text-slate-400'
                                  }`}
                                  aria-hidden="true"
                                />
                                <span className="text-xs sm:text-sm font-semibold max-w-[140px] truncate">
                                  {tabTitle}
                                </span>
                                <span
                                  className={`text-[11px] font-mono tabular-nums ${
                                    isSelected ? 'text-[#c2410c]' : 'text-slate-500'
                                  }`}
                                >
                                  ({itemCount})
                                </span>
                              </button>
                              <button
                                type="button"
                                data-testid={`remove-vehicle-tab-${idx}`}
                                aria-label={`Remover ${tabTitle}`}
                                onClick={() => handleRemoveVehicle(idx)}
                                className="min-h-[40px] px-2 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Active Vehicle Fields + Parts/Services */}
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={activeVehicle.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.16 }}
                      className={`space-y-4 ${
                        isMultiVehicle
                          ? 'p-4 sm:p-5 rounded-xl bg-slate-50/70 border border-slate-200'
                          : ''
                      }`}
                    >
                      {/* Separated Marca/Modelo + Motor/Versão + Ano */}
                      <div className="space-y-3">
                        {(restoredDraftNotice || hasAnyVehicleDraftContent) && (
                          <div
                            data-testid="clear-draft-bar"
                            className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"
                          >
                            <span>
                              {restoredDraftNotice
                                ? 'Rascunho do veículo restaurado automaticamente.'
                                : 'Dados do veículo salvos automaticamente neste navegador.'}
                            </span>
                            <button
                              type="button"
                              data-testid="clear-draft-btn"
                              onClick={handleClearVehicleDraft}
                              className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-[#ea580c] underline underline-offset-4 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>Limpar rascunho</span>
                            </button>
                          </div>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                          <div className="sm:col-span-5 space-y-1.5">
                            <label
                              htmlFor="section-vehicle-model"
                              className="block text-sm font-medium text-slate-800"
                            >
                              Marca e Modelo <span className="text-[#ea580c]">*</span>
                            </label>
                            <input
                              id="section-vehicle-model"
                              name="vehicle"
                              type="text"
                              required
                              maxLength={160}
                              aria-invalid={Boolean(vehicleError && !activeVehicle.model.trim())}
                              aria-describedby={vehicleError ? 'section-vehicle-error' : undefined}
                              value={activeVehicle.model}
                              onChange={(e) => {
                                updateActiveVehicle({ model: e.target.value });
                                if (vehicleError) setVehicleError('');
                              }}
                              placeholder={
                                activeSegment?.vehiclePlaceholder ||
                                'Ex.: Scania R450, Hilux, Retroescavadeira CAT 416E'
                              }
                              className="w-full min-h-[46px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-base sm:text-sm text-slate-950 placeholder:text-slate-400 focus:border-[#ea580c] focus:ring-2 focus:ring-[#ea580c]/20 focus:outline-none transition-colors"
                            />
                          </div>

                          <div className="sm:col-span-4 space-y-1.5">
                            <label
                              htmlFor="section-vehicle-engine"
                              className="block text-sm font-medium text-slate-800"
                            >
                              Motor / Versão{' '}
                              <span className="text-xs font-normal text-slate-400">
                                (recomendado)
                              </span>
                            </label>
                            <input
                              id="section-vehicle-engine"
                              name="vehicleEngine"
                              type="text"
                              maxLength={120}
                              value={activeVehicle.engine}
                              onChange={(e) =>
                                updateActiveVehicle({ engine: e.target.value })
                              }
                              placeholder="Ex.: DC13 450cv, 2.8 Diesel, Perkins 4 cil."
                              className="w-full min-h-[46px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-base sm:text-sm text-slate-950 placeholder:text-slate-400 focus:border-[#ea580c] focus:ring-2 focus:ring-[#ea580c]/20 focus:outline-none transition-colors"
                            />
                          </div>

                          <div className="sm:col-span-3 space-y-1.5">
                            <label
                              htmlFor="section-vehicle-year"
                              className="block text-sm font-medium text-slate-800"
                            >
                              Ano <span className="text-[#ea580c]">*</span>
                            </label>
                            <input
                              id="section-vehicle-year"
                              name="vehicleYear"
                              type="text"
                              required
                              maxLength={20}
                              aria-invalid={Boolean(vehicleError && !activeVehicle.year.trim())}
                              aria-describedby={vehicleError ? 'section-vehicle-error' : undefined}
                              value={activeVehicle.year}
                              onChange={(e) => {
                                updateActiveVehicle({ year: e.target.value });
                                if (vehicleError) setVehicleError('');
                              }}
                              placeholder="Ex.: 2022"
                              className="w-full min-h-[46px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-base sm:text-sm text-slate-950 placeholder:text-slate-400 focus:border-[#ea580c] focus:ring-2 focus:ring-[#ea580c]/20 focus:outline-none transition-colors"
                            />
                          </div>
                        </div>

                        {vehicleError && (
                          <p
                            id="section-vehicle-error"
                            role="alert"
                            className="text-xs font-medium text-red-600"
                          >
                            {vehicleError}
                          </p>
                        )}

                        {/* Progressive Disclosure: Plate & Chassis collapsed by default */}
                        <div>
                          <button
                            type="button"
                            data-testid="toggle-optional-vehicle-ids"
                            aria-expanded={activeVehicle.showOptionalIds}
                            aria-controls="optional-vehicle-ids"
                            onClick={() =>
                              updateActiveVehicle({
                                showOptionalIds: !activeVehicle.showOptionalIds,
                              })
                            }
                            className="min-h-[40px] inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-[#ea580c] transition-colors cursor-pointer"
                          >
                            {activeVehicle.showOptionalIds ? (
                              <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                            )}
                            <span>Informar Placa ou Chassi (opcional)</span>
                          </button>

                          <AnimatePresence initial={false}>
                            {activeVehicle.showOptionalIds && (
                              <motion.div
                                id="optional-vehicle-ids"
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                exit={{ opacity: 0, height: 0 }}
                                transition={{ duration: 0.2 }}
                                className="overflow-hidden"
                              >
                                <div className="mt-2.5 p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-4">
                                  <div className="sm:col-span-5 space-y-1.5">
                                    <label
                                      htmlFor="section-vehicle-plate"
                                      className="block text-sm font-medium text-slate-700"
                                    >
                                      Placa (opcional)
                                    </label>
                                    <input
                                      id="section-vehicle-plate"
                                      name="vehiclePlate"
                                      type="text"
                                      maxLength={12}
                                      value={activeVehicle.plate}
                                      onChange={(e) =>
                                        updateActiveVehicle({
                                          plate: formatBrazilianPlateInput(e.target.value),
                                        })
                                      }
                                      placeholder="Ex.: ABC1D23 ou ABC-1234"
                                      className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-sm font-mono uppercase text-slate-950 placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                                    />
                                  </div>

                                  <div className="sm:col-span-7 space-y-1.5">
                                    <label
                                      htmlFor="section-vehicle-chassis"
                                      className="block text-sm font-medium text-slate-700"
                                    >
                                      Chassi ou nº de série (opcional)
                                    </label>
                                    <input
                                      id="section-vehicle-chassis"
                                      name="vehicleChassis"
                                      type="text"
                                      maxLength={40}
                                      value={activeVehicle.chassis}
                                      onChange={(e) =>
                                        updateActiveVehicle({
                                          chassis: e.target.value.toUpperCase(),
                                        })
                                      }
                                      placeholder="Ajuda na conferência exata da aplicação"
                                      className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-sm font-mono uppercase text-slate-950 placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                                    />
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      </div>

                      {/* Part/Service Description + Type Selector + Quantity + Add More Items */}
                      <div className="space-y-3 pt-1">
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
                          <div className="sm:col-span-9 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label
                                htmlFor="section-notes"
                                className="block text-sm font-medium text-slate-800"
                              >
                                {activeVehicle.partItemType === 'service'
                                  ? 'Serviço / Prensagem desejado'
                                  : 'Peça desejada'}{' '}
                                <span className="text-[#ea580c]">*</span>
                              </label>
                              <div
                                role="group"
                                aria-label="Tipo do item principal"
                                className="inline-flex items-center gap-1.5"
                              >
                                <button
                                  type="button"
                                  data-testid="primary-item-type-part"
                                  aria-pressed={activeVehicle.partItemType === 'part'}
                                  onClick={() => updateActiveVehicle({ partItemType: 'part' })}
                                  className={`px-2.5 py-1 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                                    activeVehicle.partItemType === 'part'
                                      ? 'bg-orange-50 border-[#ea580c] text-[#9a3412] font-semibold'
                                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  Peça
                                </button>
                                <button
                                  type="button"
                                  data-testid="primary-item-type-service"
                                  aria-pressed={activeVehicle.partItemType === 'service'}
                                  onClick={() =>
                                    updateActiveVehicle({ partItemType: 'service' })
                                  }
                                  className={`px-2.5 py-1 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                                    activeVehicle.partItemType === 'service'
                                      ? 'bg-orange-50 border-[#ea580c] text-[#9a3412] font-semibold'
                                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  Serviço / Prensagem
                                </button>
                              </div>
                            </div>

                            <input
                              id="section-notes"
                              name="peca_solicitada"
                              type="text"
                              required
                              maxLength={200}
                              aria-invalid={Boolean(partError)}
                              aria-describedby={partError ? 'section-notes-error' : undefined}
                              value={activeVehicle.partDescription}
                              onChange={(e) => {
                                updateActiveVehicle({ partDescription: e.target.value });
                                if (partError) setPartError('');
                              }}
                              placeholder={
                                activeVehicle.partItemType === 'service'
                                  ? 'Ex.: Prensagem de mangueira hidráulica 2SN 1/2" com terminais JIC'
                                  : activeSegment?.partPlaceholder ||
                                    'Ex.: Kit embreagem, bomba d’água ou mangueira hidráulica 2SN...'
                              }
                              className="w-full min-h-[46px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-base sm:text-sm text-slate-950 placeholder:text-slate-400 focus:border-[#ea580c] focus:ring-2 focus:ring-[#ea580c]/20 focus:outline-none transition-colors"
                            />

                            {(showPrimaryTechNote || Boolean(activeVehicle.partTechNote)) && (
                              <input
                                id="section-part-description"
                                name="part_description"
                                type="text"
                                maxLength={500}
                                aria-label="Observação técnica, código OEM ou medida do item principal (opcional)"
                                value={activeVehicle.partTechNote}
                                onChange={(e) =>
                                  updateActiveVehicle({ partTechNote: e.target.value })
                                }
                                placeholder="Código OEM, medida ou observação técnica (opcional)"
                                className="w-full min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-50/70 border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#ea580c] focus:ring-2 focus:ring-[#ea580c]/15 focus:outline-none transition-colors"
                              />
                            )}

                            {/* Compact Collapsible Tools Bar: OEM Note, Quick Parts, Hose Builder (2), Bulk Paste (3) */}
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {!showPrimaryTechNote && !activeVehicle.partTechNote && (
                                <button
                                  type="button"
                                  data-testid="toggle-primary-tech-note-btn"
                                  onClick={() => setShowPrimaryTechNote(true)}
                                  className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                                  <span>Código OEM / obs.</span>
                                </button>
                              )}

                              <button
                                type="button"
                                data-testid="quick-parts-toggle"
                                aria-expanded={activePartTool === 'quick'}
                                onClick={() =>
                                  setActivePartTool((prev) =>
                                    prev === 'quick' ? null : 'quick'
                                  )
                                }
                                className={`min-h-[34px] px-2.5 py-1 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                                  activePartTool === 'quick'
                                    ? 'bg-orange-50 border-[#ea580c] text-[#9a3412] font-semibold'
                                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                                }`}
                              >
                                <span>Atalhos rápidos</span>
                                {activePartTool === 'quick' ? (
                                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                              </button>

                              <button
                                type="button"
                                data-testid="hose-builder-toggle"
                                aria-expanded={activePartTool === 'hose'}
                                onClick={() =>
                                  setActivePartTool((prev) =>
                                    prev === 'hose' ? null : 'hose'
                                  )
                                }
                                className={`min-h-[34px] px-2.5 py-1 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                                  activePartTool === 'hose'
                                    ? 'bg-orange-50 border-[#ea580c] text-[#9a3412] font-semibold'
                                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                                }`}
                              >
                                <Wrench className="w-3.5 h-3.5 text-[#ea580c]" aria-hidden="true" />
                                <span>Montar mangueira</span>
                              </button>

                              <button
                                type="button"
                                data-testid="bulk-paste-toggle"
                                aria-expanded={activePartTool === 'bulk'}
                                onClick={() =>
                                  setActivePartTool((prev) =>
                                    prev === 'bulk' ? null : 'bulk'
                                  )
                                }
                                className={`min-h-[34px] px-2.5 py-1 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                                  activePartTool === 'bulk'
                                    ? 'bg-orange-50 border-[#ea580c] text-[#9a3412] font-semibold'
                                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                                }`}
                              >
                                <ClipboardList className="w-3.5 h-3.5 text-[#ea580c]" aria-hidden="true" />
                                <span>Colar lista</span>
                              </button>

                              <a
                                href={buildPartPhotoWhatsAppUrl(
                                  activeVehicle,
                                  activeSegment?.title
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-testid="send-part-photo-whatsapp-btn"
                                onClick={() =>
                                  trackFunnelEvent('whatsapp_click', {
                                    source: 'part_photo_shortcut',
                                    channel: 'whatsapp',
                                    segment: activeSegment?.title,
                                  })
                                }
                                className="min-h-[34px] px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/80 hover:border-emerald-300 text-xs font-medium text-emerald-900 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                              >
                                <Camera className="w-3.5 h-3.5 text-[#15803d] shrink-0" aria-hidden="true" />
                                <span>Não sabe o nome? Mande foto no WhatsApp</span>
                              </a>
                            </div>

                            {/* Collapsible Tool Drawers */}
                            <AnimatePresence initial={false}>
                              {activePartTool === 'quick' && (
                                <motion.div
                                  key="tool-quick"
                                  data-testid="quick-parts-suggestions"
                                  initial={{ opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: 'auto' }}
                                  exit={{ opacity: 0, height: 0 }}
                                  transition={{ duration: 0.16 }}
                                  className="overflow-hidden"
                                >
                                  <div className="mt-1 p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                                    <p className="text-xs text-slate-500">
                                      Clique para preencher ou adicionar
                                      {activeSegment ? ` (${activeSegment.shortLabel})` : ''}:
                                    </p>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {quickPartSuggestions.map((suggestion) => (
                                        <button
                                          key={suggestion.label}
                                          type="button"
                                          onClick={() => handleQuickPartSelect(suggestion)}
                                          className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-orange-50 hover:border-[#ea580c] text-xs font-medium text-slate-700 hover:text-[#9a3412] transition-colors cursor-pointer whitespace-nowrap"
                                        >
                                          + {suggestion.label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </motion.div>
                              )}

                              {activePartTool === 'hose' && (
                                <motion.div
                                  key="tool-hose"
                                  data-testid="hose-builder-panel"
                                  initial={{ opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: 'auto' }}
                                  exit={{ opacity: 0, height: 0 }}
                                  transition={{ duration: 0.16 }}
                                  className="overflow-hidden"
                                >
                                  <div className="mt-1 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                                    <div className="flex items-center justify-between gap-2">
                                      <p className="text-xs font-semibold text-slate-800">
                                        Montador de mangueira hidráulica sob medida
                                      </p>
                                      <button
                                        type="button"
                                        onClick={() => setActivePartTool(null)}
                                        aria-label="Fechar montador de mangueira"
                                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                                      >
                                        <X className="w-4 h-4" aria-hidden="true" />
                                      </button>
                                    </div>

                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                      <div className="space-y-1">
                                        <label
                                          htmlFor="hose-braid"
                                          className="block text-[11px] font-medium text-slate-600"
                                        >
                                          Trama / Linha
                                        </label>
                                        <select
                                          id="hose-braid"
                                          value={hoseSpec.braid}
                                          onChange={(e) =>
                                            setHoseSpec((prev) => ({
                                              ...prev,
                                              braid: e.target.value as HydraulicHoseSpec['braid'],
                                            }))
                                          }
                                          className="w-full min-h-[38px] px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:border-[#ea580c] focus:outline-none"
                                        >
                                          {HOSE_BRAID_OPTIONS.map((opt) => (
                                            <option key={opt.value} value={opt.value}>
                                              {opt.label}
                                            </option>
                                          ))}
                                        </select>
                                      </div>

                                      <div className="space-y-1">
                                        <label
                                          htmlFor="hose-diameter"
                                          className="block text-[11px] font-medium text-slate-600"
                                        >
                                          Bitola
                                        </label>
                                        <select
                                          id="hose-diameter"
                                          value={hoseSpec.diameter}
                                          onChange={(e) =>
                                            setHoseSpec((prev) => ({
                                              ...prev,
                                              diameter:
                                                e.target.value as HydraulicHoseSpec['diameter'],
                                            }))
                                          }
                                          className="w-full min-h-[38px] px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:border-[#ea580c] focus:outline-none"
                                        >
                                          {HOSE_DIAMETER_OPTIONS.map((dia) => (
                                            <option key={dia} value={dia}>
                                              {dia}
                                            </option>
                                          ))}
                                        </select>
                                      </div>

                                      <div className="space-y-1">
                                        <label
                                          htmlFor="hose-length"
                                          className="block text-[11px] font-medium text-slate-600"
                                        >
                                          Comprimento
                                        </label>
                                        <div className="flex rounded-lg border border-slate-300 bg-white overflow-hidden min-h-[38px]">
                                          <input
                                            id="hose-length"
                                            type="text"
                                            inputMode="decimal"
                                            value={hoseSpec.lengthValue}
                                            onChange={(e) =>
                                              setHoseSpec((prev) => ({
                                                ...prev,
                                                lengthValue: e.target.value.slice(0, 8),
                                              }))
                                            }
                                            placeholder="1.5"
                                            className="w-full px-2 py-1.5 text-xs font-mono text-slate-900 focus:outline-none"
                                          />
                                          <select
                                            aria-label="Unidade do comprimento"
                                            value={hoseSpec.lengthUnit}
                                            onChange={(e) =>
                                              setHoseSpec((prev) => ({
                                                ...prev,
                                                lengthUnit: e.target.value as 'm' | 'cm',
                                              }))
                                            }
                                            className="border-l border-slate-200 bg-slate-50 px-1.5 text-xs text-slate-700 focus:outline-none"
                                          >
                                            <option value="m">m</option>
                                            <option value="cm">cm</option>
                                          </select>
                                        </div>
                                      </div>

                                      <div className="space-y-1">
                                        <label
                                          htmlFor="hose-qty"
                                          className="block text-[11px] font-medium text-slate-600"
                                        >
                                          Qtd.
                                        </label>
                                        <input
                                          id="hose-qty"
                                          type="number"
                                          min={1}
                                          max={999}
                                          value={hoseSpec.quantity}
                                          onChange={(e) =>
                                            setHoseSpec((prev) => ({
                                              ...prev,
                                              quantity: clampQuantity(e.target.value),
                                            }))
                                          }
                                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900 focus:border-[#ea580c] focus:outline-none"
                                        />
                                      </div>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                      <div className="space-y-1">
                                        <span className="block text-[11px] font-medium text-slate-600">
                                          Terminal Ponta 1
                                        </span>
                                        <div className="grid grid-cols-2 gap-1.5">
                                          <select
                                            aria-label="Tipo terminal ponta 1"
                                            value={hoseSpec.end1Type}
                                            onChange={(e) =>
                                              setHoseSpec((prev) => ({
                                                ...prev,
                                                end1Type:
                                                  e.target.value as HydraulicHoseSpec['end1Type'],
                                              }))
                                            }
                                            className="min-h-[36px] px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:border-[#ea580c] focus:outline-none"
                                          >
                                            {HOSE_FITTING_TYPES.map((t) => (
                                              <option key={t} value={t}>
                                                {t}
                                              </option>
                                            ))}
                                          </select>
                                          <select
                                            aria-label="Ângulo terminal ponta 1"
                                            value={hoseSpec.end1Angle}
                                            onChange={(e) =>
                                              setHoseSpec((prev) => ({
                                                ...prev,
                                                end1Angle:
                                                  e.target.value as HydraulicHoseSpec['end1Angle'],
                                              }))
                                            }
                                            className="min-h-[36px] px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:border-[#ea580c] focus:outline-none"
                                          >
                                            {HOSE_FITTING_ANGLES.map((a) => (
                                              <option key={a} value={a}>
                                                {a}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                      </div>

                                      <div className="space-y-1">
                                        <span className="block text-[11px] font-medium text-slate-600">
                                          Terminal Ponta 2
                                        </span>
                                        <div className="grid grid-cols-2 gap-1.5">
                                          <select
                                            aria-label="Tipo terminal ponta 2"
                                            value={hoseSpec.end2Type}
                                            onChange={(e) =>
                                              setHoseSpec((prev) => ({
                                                ...prev,
                                                end2Type:
                                                  e.target.value as HydraulicHoseSpec['end2Type'],
                                              }))
                                            }
                                            className="min-h-[36px] px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:border-[#ea580c] focus:outline-none"
                                          >
                                            {HOSE_FITTING_TYPES.map((t) => (
                                              <option key={t} value={t}>
                                                {t}
                                              </option>
                                            ))}
                                          </select>
                                          <select
                                            aria-label="Ângulo terminal ponta 2"
                                            value={hoseSpec.end2Angle}
                                            onChange={(e) =>
                                              setHoseSpec((prev) => ({
                                                ...prev,
                                                end2Angle:
                                                  e.target.value as HydraulicHoseSpec['end2Angle'],
                                              }))
                                            }
                                            className="min-h-[36px] px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:border-[#ea580c] focus:outline-none"
                                          >
                                            {HOSE_FITTING_ANGLES.map((a) => (
                                              <option key={a} value={a}>
                                                {a}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                      </div>
                                    </div>

                                    <div className="rounded-lg bg-white border border-slate-200 px-3 py-2 text-xs text-slate-700 space-y-0.5">
                                      <p className="font-semibold text-slate-900">
                                        {hosePreview.description}
                                      </p>
                                      <p className="text-slate-500">
                                        {hosePreview.techNote} · Qtd.: {hosePreview.quantity}
                                      </p>
                                    </div>

                                    <button
                                      type="button"
                                      data-testid="add-built-hose-btn"
                                      onClick={handleAddBuiltHose}
                                      className="w-full sm:w-auto min-h-[38px] px-4 py-1.5 rounded-lg bg-[#ea580c] hover:bg-[#c2410c] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                    >
                                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>Adicionar mangueira ao pedido</span>
                                    </button>
                                  </div>
                                </motion.div>
                              )}

                              {activePartTool === 'bulk' && (
                                <motion.div
                                  key="tool-bulk"
                                  data-testid="bulk-paste-panel"
                                  initial={{ opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: 'auto' }}
                                  exit={{ opacity: 0, height: 0 }}
                                  transition={{ duration: 0.16 }}
                                  className="overflow-hidden"
                                >
                                  <div className="mt-1 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                                    <div className="flex items-center justify-between gap-2">
                                      <label
                                        htmlFor="bulk-parts-textarea"
                                        className="text-xs font-semibold text-slate-800"
                                      >
                                        Cole sua lista do WhatsApp ou Excel (1 item por linha)
                                      </label>
                                      <button
                                        type="button"
                                        onClick={() => setActivePartTool(null)}
                                        aria-label="Fechar importação de lista"
                                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                                      >
                                        <X className="w-4 h-4" aria-hidden="true" />
                                      </button>
                                    </div>

                                    <textarea
                                      id="bulk-parts-textarea"
                                      rows={4}
                                      value={bulkPasteText}
                                      onChange={(e) => setBulkPasteText(e.target.value)}
                                      placeholder={'Ex.:\n2x Filtro separador diesel\n1 Kit embreagem\nAmortecedor dianteiro - 2'}
                                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                                    />

                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-xs text-slate-500">
                                        {parsedBulkPreview.length > 0
                                          ? `${parsedBulkPreview.length} ${
                                              parsedBulkPreview.length === 1
                                                ? 'item identificado'
                                                : 'itens identificados'
                                            }`
                                          : 'Quantidades (ex.: 2x ou - 3) são reconhecidas automaticamente.'}
                                      </span>
                                      <button
                                        type="button"
                                        data-testid="import-bulk-parts-btn"
                                        disabled={parsedBulkPreview.length === 0}
                                        onClick={handleImportBulkParts}
                                        className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#ea580c] hover:bg-[#c2410c] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                      >
                                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                        <span>Importar itens</span>
                                      </button>
                                    </div>
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>

                          <div className="sm:col-span-3 space-y-2">
                            <label
                              htmlFor="section-part-qty"
                              className="block text-sm font-medium text-slate-800 sm:pt-0.5"
                            >
                              Quantidade
                            </label>
                            <div className="flex items-center rounded-lg border border-slate-300 bg-white min-h-[46px] overflow-hidden">
                              <button
                                type="button"
                                aria-label="Diminuir quantidade da peça principal"
                                onClick={() =>
                                  updateActiveVehicle({
                                    partQuantity: clampQuantity(activeVehicle.partQuantity - 1),
                                  })
                                }
                                className="min-w-[40px] min-h-[44px] px-3 text-slate-600 hover:bg-slate-100 hover:text-slate-950 font-semibold transition-colors cursor-pointer"
                              >
                                −
                              </button>
                              <input
                                id="section-part-qty"
                                type="number"
                                min={1}
                                max={999}
                                value={activeVehicle.partQuantity}
                                onChange={(e) =>
                                  updateActiveVehicle({
                                    partQuantity: clampQuantity(e.target.value),
                                  })
                                }
                                className="w-full text-center bg-transparent text-slate-950 font-mono text-sm py-2 focus:outline-none"
                              />
                              <button
                                type="button"
                                aria-label="Aumentar quantidade da peça principal"
                                onClick={() =>
                                  updateActiveVehicle({
                                    partQuantity: clampQuantity(activeVehicle.partQuantity + 1),
                                  })
                                }
                                className="min-w-[40px] min-h-[44px] px-3 text-slate-600 hover:bg-slate-100 hover:text-slate-950 font-semibold transition-colors cursor-pointer"
                              >
                                +
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Additional Parts / Services with smooth AnimatePresence */}
                        <AnimatePresence initial={false}>
                          {activeVehicle.additionalParts.length > 0 && (
                            <div className="space-y-3 pt-2">
                              {activeVehicle.additionalParts.map((item, idx) => (
                                <motion.div
                                  key={item.id}
                                  initial={{ opacity: 0, y: 8 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0, y: -6 }}
                                  transition={{ duration: 0.18 }}
                                  data-testid={`additional-part-row-${idx}`}
                                  className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2.5"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <label
                                      htmlFor={`extra-part-desc-${item.id}`}
                                      className="block text-xs font-semibold text-slate-700"
                                    >
                                      Item #{idx + 2}
                                    </label>
                                    <div
                                      role="group"
                                      aria-label={`Tipo do item ${idx + 2}`}
                                      className="inline-flex items-center gap-1.5"
                                    >
                                      <button
                                        type="button"
                                        data-testid={`additional-item-type-${idx}-part`}
                                        aria-pressed={item.itemType === 'part'}
                                        onClick={() =>
                                          handleUpdateAdditionalPart(item.id, {
                                            itemType: 'part',
                                          })
                                        }
                                        className={`px-2.5 py-1 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                                          item.itemType === 'part'
                                            ? 'bg-orange-50 border-[#ea580c] text-[#9a3412] font-semibold'
                                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                                        }`}
                                      >
                                        Peça
                                      </button>
                                      <button
                                        type="button"
                                        data-testid={`additional-item-type-${idx}-service`}
                                        aria-pressed={item.itemType === 'service'}
                                        onClick={() =>
                                          handleUpdateAdditionalPart(item.id, {
                                            itemType: 'service',
                                          })
                                        }
                                        className={`px-2.5 py-1 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                                          item.itemType === 'service'
                                            ? 'bg-orange-50 border-[#ea580c] text-[#9a3412] font-semibold'
                                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                                        }`}
                                      >
                                        Serviço / Prensagem
                                      </button>
                                    </div>
                                  </div>

                                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                                    <div className="sm:col-span-8 space-y-2">
                                      <input
                                        id={`extra-part-desc-${item.id}`}
                                        type="text"
                                        maxLength={200}
                                        value={item.description}
                                        onChange={(e) =>
                                          handleUpdateAdditionalPart(item.id, {
                                            description: e.target.value,
                                          })
                                        }
                                        placeholder={
                                          item.itemType === 'service'
                                            ? 'Ex.: Prensagem de mangueira 4SH 3/4" sob medida'
                                            : 'Nome da peça (ex.: Filtro separador diesel)'
                                        }
                                        className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-950 placeholder:text-slate-400 focus:border-[#ea580c] focus:outline-none"
                                      />
                                      <input
                                        id={`extra-part-note-${item.id}`}
                                        data-testid={`additional-item-note-${idx}`}
                                        type="text"
                                        maxLength={500}
                                        aria-label={`Observação técnica ou código OEM do item ${idx + 2} (opcional)`}
                                        value={item.techNote}
                                        onChange={(e) =>
                                          handleUpdateAdditionalPart(item.id, {
                                            techNote: e.target.value,
                                          })
                                        }
                                        placeholder="Código OEM, medida ou observação técnica (opcional)"
                                        className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-50/70 border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-[#ea580c] focus:outline-none"
                                      />
                                    </div>

                                    <div className="sm:col-span-4 flex items-center gap-2">
                                      <div className="flex-1 flex items-center rounded-lg border border-slate-300 bg-white min-h-[44px] overflow-hidden">
                                        <button
                                          type="button"
                                          aria-label={`Diminuir quantidade do item ${idx + 2}`}
                                          onClick={() =>
                                            handleUpdateAdditionalPart(item.id, {
                                              quantity: clampQuantity(item.quantity - 1),
                                            })
                                          }
                                          className="min-w-[36px] min-h-[42px] px-2 text-slate-600 hover:bg-slate-100 font-semibold cursor-pointer"
                                        >
                                          −
                                        </button>
                                        <input
                                          id={`extra-part-qty-${item.id}`}
                                          type="number"
                                          min={1}
                                          max={999}
                                          aria-label={`Quantidade do item ${idx + 2}`}
                                          value={item.quantity}
                                          onChange={(e) =>
                                            handleUpdateAdditionalPart(item.id, {
                                              quantity: clampQuantity(e.target.value),
                                            })
                                          }
                                          className="w-full text-center bg-transparent text-slate-950 font-mono text-sm py-1.5 focus:outline-none"
                                        />
                                        <button
                                          type="button"
                                          aria-label={`Aumentar quantidade do item ${idx + 2}`}
                                          onClick={() =>
                                            handleUpdateAdditionalPart(item.id, {
                                              quantity: clampQuantity(item.quantity + 1),
                                            })
                                          }
                                          className="min-w-[36px] min-h-[42px] px-2 text-slate-600 hover:bg-slate-100 font-semibold cursor-pointer"
                                        >
                                          +
                                        </button>
                                      </div>

                                      <button
                                        type="button"
                                        aria-label={`Remover item ${idx + 2}`}
                                        onClick={() => handleRemoveAdditionalPart(item.id)}
                                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-500 hover:text-red-600 hover:border-red-300 transition-colors cursor-pointer shrink-0"
                                      >
                                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                                      </button>
                                    </div>
                                  </div>
                                </motion.div>
                              ))}
                            </div>
                          )}
                        </AnimatePresence>

                        {partError && (
                          <p
                            id="section-notes-error"
                            role="alert"
                            className="text-xs font-medium text-red-600"
                          >
                            {partError}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            data-testid="add-another-part-btn"
                            onClick={handleAddAnotherPart}
                            className="min-h-[40px] inline-flex items-center gap-1.5 text-sm font-semibold text-[#ea580c] hover:text-[#c2410c] transition-colors cursor-pointer"
                          >
                            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>Adicionar outra peça ou serviço</span>
                          </button>

                          {isMultiVehicle && (
                            <div className="relative">
                              <button
                                type="button"
                                data-testid="copy-parts-to-vehicle-btn"
                                onClick={() => {
                                  if (vehicles.length === 2) {
                                    const otherIdx = safeActiveIndex === 0 ? 1 : 0;
                                    handleCopyPartsToTarget(otherIdx);
                                  } else {
                                    setShowCopyMenu((prev) => !prev);
                                  }
                                }}
                                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-[#ea580c] text-xs font-medium text-slate-700 hover:text-[#9a3412] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>Copiar peças deste veículo para outro</span>
                              </button>

                              {showCopyMenu && vehicles.length >= 3 && (
                                <div
                                  role="menu"
                                  data-testid="copy-parts-target-menu"
                                  className="absolute right-0 mt-1.5 w-64 rounded-xl bg-white border border-slate-200 shadow-lg p-1.5 z-20 space-y-1"
                                >
                                  <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-500">
                                    Copiar itens para:
                                  </p>
                                  {vehicles.map((veh, idx) => {
                                    if (idx === safeActiveIndex) return null;
                                    const label = veh.model.trim() || `Veículo ${idx + 1}`;
                                    return (
                                      <button
                                        key={veh.id}
                                        type="button"
                                        role="menuitem"
                                        onClick={() => handleCopyPartsToTarget(idx)}
                                        className="w-full text-left px-2.5 py-2 rounded-lg text-xs font-medium text-slate-700 hover:bg-orange-50 hover:text-[#9a3412] transition-colors cursor-pointer truncate"
                                      >
                                        {label}
                                      </button>
                                    );
                                  })}
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => handleCopyPartsToTarget('all')}
                                    className="w-full text-left px-2.5 py-2 rounded-lg border-t border-slate-100 text-xs font-semibold text-[#ea580c] hover:bg-orange-50 transition-colors cursor-pointer"
                                  >
                                    Copiar para todos os outros veículos
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                          {!isMultiVehicle && activeVehicle.additionalParts.length > 0 && (
                            <span className="text-xs text-slate-500 tabular-nums">
                              {1 + activeVehicle.additionalParts.length} itens na solicitação
                            </span>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  </AnimatePresence>

                  {/* Compact Single-Row "+ Adicionar outro veículo" CTA */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <span className="text-xs text-slate-500">
                      Precisa cotar mais veículos ou máquinas no mesmo envio?
                    </span>
                    <button
                      type="button"
                      data-testid="add-another-vehicle-btn"
                      disabled={vehicles.length >= MAX_BATCH_VEHICLES}
                      onClick={handleAddVehicle}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-50 hover:bg-orange-50 border border-slate-200 hover:border-[#ea580c] disabled:opacity-50 text-slate-800 hover:text-[#9a3412] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Plus className="w-4 h-4 text-[#ea580c] shrink-0" aria-hidden="true" />
                      <span>Adicionar outro veículo</span>
                    </button>
                  </div>
                </div>

                {/* Multi-Vehicle Mini Summary before Submit */}
                {isMultiVehicle && (
                  <div
                    data-testid="multi-vehicle-summary"
                    className="rounded-xl bg-slate-900 text-slate-100 px-4 py-3 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2"
                  >
                    <span>
                      <strong className="text-orange-400">Resumo:</strong>{' '}
                      {vehicles.length} veículos · {progressState.totalValidItems}{' '}
                      {progressState.totalValidItems === 1 ? 'item' : 'itens'} — você receberá 1
                      orçamento separado por veículo no WhatsApp.
                    </span>
                  </div>
                )}

                {/* Submit Button + Quiet Privacy Link */}
                <div className="pt-1 space-y-3">
                  <motion.button
                    type="submit"
                    data-testid="quick-quote-submit-btn"
                    disabled={submitting}
                    aria-busy={submitting}
                    whileTap={submitting ? undefined : { scale: 0.985 }}
                    className="group relative overflow-hidden w-full min-h-[52px] px-6 py-3.5 rounded-lg bg-[#ea580c] hover:bg-[#c2410c] disabled:bg-[#c2410c] disabled:opacity-95 disabled:cursor-wait text-white text-base font-semibold inline-flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer"
                  >
                    {submitting && (
                      <>
                        <span
                          aria-hidden="true"
                          className="quote-btn-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/25 to-transparent"
                        />
                        <span
                          aria-hidden="true"
                          className="quote-btn-progress pointer-events-none absolute bottom-0 left-0 h-1 w-2/5 rounded-full bg-white/85"
                        />
                      </>
                    )}
                    {submitting ? (
                      <>
                        <Loader2
                          className="relative z-10 w-5 h-5 animate-spin shrink-0"
                          aria-hidden="true"
                        />
                        <span className="relative z-10">
                          {liveDeliveryStage === 'server_received'
                            ? 'Confirmando envio do pedido...'
                            : isMultiVehicle
                              ? `Enviando lote com ${vehicles.length} veículos...`
                              : 'Enviando sua solicitação...'}
                        </span>
                        <span className="sr-only">Aguarde enquanto enviamos seu orçamento.</span>
                      </>
                    ) : (
                      <>
                        <span className="relative z-10">
                          {isMultiVehicle
                            ? `Pedir Orçamento para ${vehicles.length} Veículos`
                            : 'Pedir Orçamento Agora'}
                        </span>
                        <ArrowUpRight
                          className="relative z-10 w-5 h-5 shrink-0 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform"
                          aria-hidden="true"
                        />
                      </>
                    )}
                  </motion.button>

                  <p className="text-xs text-slate-500 leading-relaxed text-center sm:text-left">
                    Seus dados são usados apenas para conferir a peça e retornar seu orçamento.{' '}
                    {onOpenPrivacyPolicy ? (
                      <button
                        type="button"
                        data-testid="section-privacy-policy-btn"
                        onClick={onOpenPrivacyPolicy}
                        className="text-slate-700 hover:text-slate-950 underline underline-offset-4 font-medium cursor-pointer"
                      >
                        Ler Política de Privacidade (LGPD)
                      </button>
                    ) : (
                      <a
                        href="/privacidade"
                        className="text-slate-700 hover:text-slate-950 underline underline-offset-4 font-medium"
                      >
                        Ler Política de Privacidade (LGPD)
                      </a>
                    )}
                  </p>
                </div>
              </form>
            </div>
          </ScrollReveal>
        </div>
      </ScrollReveal>
    </section>
  );
});
