import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BulkCheckFormData,
  CategoryFilter,
  CheckFormData,
  Equipment,
  EquipmentCategory,
  EquipmentFormData,
  GlobalEquipmentModel,
  InvitePreview,
  MaintenanceLog,
  SortOption,
  RecipientInvitation,
  StationSettings,
  StatusFilter,
  ToastMessage,
  User,
} from './types';
import { apiService, type BootstrapPayload } from './services/api';
import {
  googleSignIn,
  hasPasswordSession,
  signOutAll,
  subscribeAuthState,
} from './services/googleAuth';
import {
  STATUS_PRIORITY,
  autoCorrectCodeChars,
  autoCorrectEquipmentId,
  canChangeEquipmentCodeRole,
  canEditEquipmentRole,
  canManageStationRole,
  diagnoseEquipmentId,
  exportInventoryToCsv,
  extractEquipmentIdFromUrl,
  getStatusLabel,
  isValidEquipmentId,
} from './utils';
import { getSharedTasks, resolveEquipmentTasks } from './taskSchedule';
import { getErrorMessage, isAbortError } from './lib/errors';
import AppShell, { type AppView } from './components/AppShell';
import DashboardView, { type InventoryStats } from './components/DashboardView';
import InventoryView from './components/InventoryView';
import EquipmentForm from './components/EquipmentForm';
import EquipmentDetailView, { type EquipmentDetailTab } from './components/EquipmentDetailView';
import LoginForm from './components/LoginForm';
import ConfirmDialog from './components/ConfirmDialog';
import ToastContainer from './components/ToastContainer';
import QuickCheckModal from './components/QuickCheckModal';
import StationOnboarding from './components/StationOnboarding';
import UnassignedStationView from './components/UnassignedStationView';
import { lazyWithRetry } from './lib/lazyWithRetry';

const Scanner = lazyWithRetry(() => import('./components/Scanner'));
const MaintenanceHistory = lazyWithRetry(() => import('./components/MaintenanceHistory'));
const GlobalCatalog = lazyWithRetry(() => import('./components/GlobalCatalog'));
const SettingsModal = lazyWithRetry(() => import('./components/SettingsModal'));
const ChangePasswordModal = lazyWithRetry(() => import('./components/ChangePasswordModal'));
const BulkCheckModal = lazyWithRetry(() => import('./components/BulkCheckModal'));
const StationTeamView = lazyWithRetry(() => import('./components/StationTeamView'));
const AdminUsersView = lazyWithRetry(() => import('./components/AdminUsersView'));
const QRLabelsSheet = lazyWithRetry(() =>
  import('./components/QRCodeModal').then((m) => ({ default: m.QRLabelsSheet }))
);

const MAX_RECENT_LOGS = 10;

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);

  const [view, setView] = useState<AppView>('dashboard');
  const [returnView, setReturnView] = useState<
    'dashboard' | 'inventory' | 'all-history' | 'qr-labels'
  >('inventory');
  const [categories, setCategories] = useState<EquipmentCategory[]>([]);
  const [models, setModels] = useState<GlobalEquipmentModel[]>([]);
  const [inventory, setInventory] = useState<Equipment[]>([]);
  const [recentLogs, setRecentLogs] = useState<MaintenanceLog[]>([]);
  const [selectedItem, setSelectedItem] = useState<Equipment | null>(null);
  const [itemTab, setItemTab] = useState<EquipmentDetailTab>('overview');
  const [itemHistoryNonce, setItemHistoryNonce] = useState(0);
  const [duplicateSource, setDuplicateSource] = useState<Equipment | null>(null);
  const [prefillAddId, setPrefillAddId] = useState<string | undefined>(undefined);
  const [catalogEditModelId, setCatalogEditModelId] = useState<string | null>(null);

  const [showScanner, setShowScanner] = useState(false);
  const [showQuickCheckPicker, setShowQuickCheckPicker] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [selectedInventoryIds, setSelectedInventoryIds] = useState<string[]>([]);
  const [showBulkCheckModal, setShowBulkCheckModal] = useState(false);
  const [stationSettings, setStationSettings] = useState<StationSettings>({
    stationName: '',
    stationCode: '',
    stationAddress: '',
    warningDaysBeforeDue: 3,
    onboardingCompleted: true,
    locations: [],
  });
  const [pendingInvitationsForUser, setPendingInvitationsForUser] = useState<RecipientInvitation[]>(
    []
  );
  const [inviteToken, setInviteToken] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get('invite');
    return t && t.trim() ? t.trim() : null;
  });
  const [dataLoaded, setDataLoaded] = useState(false);
  const [pendingDeepLinkId, setPendingDeepLinkId] = useState<string | null>(() => {
    const fromUrl = extractEquipmentIdFromUrl(window.location.pathname, window.location.search);
    if (fromUrl) {
      try {
        window.sessionStorage.setItem('fireguard_pending_item_id', fromUrl);
      } catch {
        // Ignore storage restrictions
      }
      return fromUrl;
    }
    try {
      const fromStorage = window.sessionStorage
        .getItem('fireguard_pending_item_id')
        ?.trim()
        .toUpperCase();
      return fromStorage && isValidEquipmentId(fromStorage) ? fromStorage : null;
    } catch {
      return null;
    }
  });
  // Invitation opened by a password user who already belongs to another station
  const [stationSwitchInvite, setStationSwitchInvite] = useState<{
    token: string;
    stationName: string;
  } | null>(null);
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('All');
  const [sortBy, setSortBy] = useState<SortOption>('priority');

  const [pendingDelete, setPendingDelete] = useState<Equipment | null>(null);
  const [unknownScannedId, setUnknownScannedId] = useState<string | null>(null);
  const [newlyCreatedModelPrompt, setNewlyCreatedModelPrompt] =
    useState<GlobalEquipmentModel | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Sequence counter & AbortController guard against overlapping/out-of-order bootstrap refreshes
  const bootstrapSeqRef = useRef(0);
  const bootstrapAbortRef = useRef<AbortController | null>(null);

  const isAdmin = user?.role === 'admin';
  const canManageStation = canManageStationRole(user?.role);
  const canEditEquipment = canEditEquipmentRole(user?.role);
  const canChangeEquipmentCode = canChangeEquipmentCodeRole(user?.role);

  // Strip sensitive ?invite= token from URL bar immediately on load (preserve /item/:id deep link)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('invite')) {
      params.delete('invite');
      const nextSearch = params.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
      );
    }
  }, []);

  const clearInviteFromUrl = useCallback(() => {
    setInviteToken(null);
    setInvitePreview(null);
    if (window.location.search.includes('invite=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const pushToast = useCallback((type: ToastMessage['type'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-2), { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Load invite preview if URL contains ?invite=<token>
  useEffect(() => {
    if (!inviteToken) {
      setInvitePreview(null);
      return;
    }
    const controller = new AbortController();
    apiService
      .previewInvitation(inviteToken, controller.signal)
      .then((preview) => {
        if (!controller.signal.aborted) setInvitePreview(preview);
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        setInvitePreview({ valid: false, reason: 'Pozvánku se nepodařilo ověřit.' });
      });
    return () => {
      controller.abort();
    };
  }, [inviteToken]);

  const applyBootstrapPayload = useCallback((data: BootstrapPayload) => {
    setUser(data.user);
    setStationSettings(data.stationSettings);
    setCategories(data.categories);
    setModels(data.models);
    setInventory(data.inventory);
    setRecentLogs(data.recentLogs ?? []);
    setPendingInvitationsForUser(data.pendingInvitationsForUser ?? []);
    setDataError(null);
    setDataLoaded(true);
  }, []);

  const loadData = useCallback(
    async (explicitInviteToken?: string) => {
      bootstrapAbortRef.current?.abort();
      const controller = new AbortController();
      bootstrapAbortRef.current = controller;
      const reqSeq = ++bootstrapSeqRef.current;

      try {
        const data = await apiService.bootstrap(explicitInviteToken, controller.signal);
        if (reqSeq !== bootstrapSeqRef.current || controller.signal.aborted) return;
        applyBootstrapPayload(data);
      } catch (err) {
        if (isAbortError(err) || reqSeq !== bootstrapSeqRef.current) return;
        const msg = getErrorMessage(err, 'Nepodařilo se načíst data inventáře.');
        setDataError(msg);
        pushToast('error', msg);
      }
    },
    [applyBootstrapPayload, pushToast]
  );

  useEffect(() => {
    return () => {
      bootstrapAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeAuthState(async (fbUser) => {
      if (!active) return;

      // Never wipe out an active email+password session when Firebase reports no Google user
      if (!fbUser) {
        if (!hasPasswordSession()) {
          bootstrapAbortRef.current?.abort();
          bootstrapSeqRef.current += 1;
          setUser(null);
          setCategories([]);
          setModels([]);
          setInventory([]);
          setRecentLogs([]);
          setPendingInvitationsForUser([]);
          setDataLoaded(false);
        }
        setInitializing(false);
        return;
      }

      const reqSeq = ++bootstrapSeqRef.current;
      try {
        const data = await apiService.bootstrap(inviteToken || undefined);
        if (!active || reqSeq !== bootstrapSeqRef.current) return;
        applyBootstrapPayload(data);
        setAuthError(null);
        if (inviteToken && data.user.stationId) {
          clearInviteFromUrl();
        }
      } catch (err) {
        if (!active || isAbortError(err) || reqSeq !== bootstrapSeqRef.current) return;
        const msg = getErrorMessage(err, 'Nepodařilo se ověřit přihlášení a načíst data jednotky.');
        setAuthError(msg);
        pushToast('error', msg);
      } finally {
        if (active) setInitializing(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [applyBootstrapPayload, clearInviteFromUrl, inviteToken, pushToast]);

  const handlePasswordLogin = useCallback(
    async (params: { email: string; password: string }) => {
      setAuthLoading(true);
      setAuthError(null);
      try {
        await apiService.login(params);
        const reqSeq = ++bootstrapSeqRef.current;
        let data = await apiService.bootstrap();
        if (inviteToken && invitePreview?.valid) {
          if (data.user.stationId) {
            setStationSwitchInvite({
              token: inviteToken,
              stationName: invitePreview.stationName ?? '',
            });
          } else {
            try {
              await apiService.acceptInvitation(inviteToken);
              data = await apiService.bootstrap();
            } catch (err) {
              pushToast('error', getErrorMessage(err, 'Nepodařilo se přijmout pozvánku.'));
            }
          }
        }
        if (reqSeq === bootstrapSeqRef.current) {
          applyBootstrapPayload(data);
        }
        if (inviteToken) {
          clearInviteFromUrl();
        }
        pushToast(
          'success',
          data.user.stationName
            ? `Přihlášeno k jednotce ${data.user.stationName}.`
            : 'Úspěšně přihlášeno.'
        );
      } catch (err) {
        const message = getErrorMessage(err, 'Přihlášení se nezdařilo.');
        setAuthError(message);
        throw new Error(message);
      } finally {
        setAuthLoading(false);
      }
    },
    [applyBootstrapPayload, clearInviteFromUrl, invitePreview, inviteToken, pushToast]
  );

  const handlePasswordRegister = useCallback(
    async (params: { name: string; email: string; password: string; inviteToken?: string }) => {
      setAuthLoading(true);
      setAuthError(null);
      try {
        await apiService.register(params);
        const reqSeq = ++bootstrapSeqRef.current;
        const data = await apiService.bootstrap();
        if (reqSeq === bootstrapSeqRef.current) {
          applyBootstrapPayload(data);
        }
        clearInviteFromUrl();
        pushToast(
          'success',
          data.stationSettings.onboardingCompleted
            ? `Účet vytvořen a připojen k jednotce ${data.user.stationName}.`
            : 'Účet vytvořen. Nastavte nyní údaje své nové jednotky (JSDH).'
        );
      } catch (err) {
        const message = getErrorMessage(err, 'Registrace se nezdařila.');
        setAuthError(message);
        throw new Error(message);
      } finally {
        setAuthLoading(false);
      }
    },
    [applyBootstrapPayload, clearInviteFromUrl, pushToast]
  );

  const handleAppGoogleSignIn = useCallback(
    async (tokenFromForm?: string) => {
      setAuthLoading(true);
      setAuthError(null);
      try {
        await googleSignIn();
        const effectiveInvite = tokenFromForm || inviteToken || undefined;
        const reqSeq = ++bootstrapSeqRef.current;
        const data = await apiService.bootstrap(effectiveInvite);
        if (reqSeq === bootstrapSeqRef.current) {
          applyBootstrapPayload(data);
        }
        if (effectiveInvite && data.user.stationId) {
          clearInviteFromUrl();
        }
        pushToast(
          'success',
          data.user.stationName
            ? `Přihlášeno k jednotce ${data.user.stationName}.`
            : 'Přihlášeno účtem Google.'
        );
      } catch (err) {
        const message = getErrorMessage(
          err,
          'Přihlášení účtem Google bylo zrušeno nebo se nezdařilo.'
        );
        setAuthError(message);
        throw new Error(message);
      } finally {
        setAuthLoading(false);
      }
    },
    [applyBootstrapPayload, clearInviteFromUrl, inviteToken, pushToast]
  );

  const handleLogout = async () => {
    bootstrapAbortRef.current?.abort();
    bootstrapSeqRef.current += 1;
    await signOutAll();
    setUser(null);
    setCategories([]);
    setModels([]);
    setInventory([]);
    setRecentLogs([]);
    setPendingInvitationsForUser([]);
    setDataLoaded(false);
    setStationSwitchInvite(null);
    setSelectedItem(null);
    setItemTab('overview');
    setShowSettingsModal(false);
    setShowChangePasswordModal(false);
    setSelectedInventoryIds([]);
    setView('dashboard');
  };

  const handleChangePassword = async (params: {
    currentPassword: string;
    newPassword: string;
  }) => {
    const res = await apiService.changePassword(params);
    setUser(res.user);
    setStationSettings(res.stationSettings);
    pushToast('success', 'Heslo bylo úspěšně změněno. Ostatní aktivní relace byly odhlášeny.');
  };

  const handleAcceptPendingInvitation = async (token: string) => {
    try {
      const res = await apiService.acceptInvitation(token);
      clearInviteFromUrl();
      await loadData();
      pushToast('success', `Byli jste připojeni k jednotce ${res.user.stationName ?? ''}.`);
    } catch (err) {
      pushToast('error', getErrorMessage(err, 'Nepodařilo se přijmout pozvánku.'));
    }
  };

  const handleCreateOwnStation = async () => {
    try {
      await apiService.createStationForSelf();
      await loadData();
      pushToast('success', 'Nová jednotka byla založena. Dokončete prosím její nastavení.');
    } catch (err) {
      pushToast('error', getErrorMessage(err, 'Nepodařilo se založit novou jednotku.'));
    }
  };

  const handleSaveSettings = async (payload: {
    userName: string;
    userEmail: string;
    stationSettings: StationSettings;
  }) => {
    const prevWarningDays = stationSettings.warningDaysBeforeDue;
    const prevLocationNames = new Map(stationSettings.locations.map((l) => [l.id, l.name]));

    const { user: updatedUser, stationSettings: updatedSettings } =
      await apiService.saveUserAndStationSettings(payload);
    setUser(updatedUser);
    setStationSettings(updatedSettings);

    const warningChanged = updatedSettings.warningDaysBeforeDue !== prevWarningDays;
    const locationRenamed = updatedSettings.locations.some(
      (loc) => prevLocationNames.has(loc.id) && prevLocationNames.get(loc.id) !== loc.name
    );

    if (warningChanged || locationRenamed) {
      // Refresh only station inventory when due threshold or location display names changed
      try {
        const refreshedInventory = await apiService.getInventory();
        setInventory(refreshedInventory);
        setSelectedItem((current) =>
          current ? (refreshedInventory.find((i) => i.id === current.id) ?? current) : null
        );
      } catch {
        // Non-fatal: settings are saved; keep current view responsive
      }
    }

    pushToast('success', 'Nastavení uživatele a jednotky bylo uloženo.');
  };

  const categoryMap = useMemo(() => {
    const map: Record<string, EquipmentCategory> = {};
    for (const cat of categories) map[cat.id] = cat;
    return map;
  }, [categories]);

  const modelMap = useMemo(() => {
    const map: Record<string, GlobalEquipmentModel> = {};
    for (const mod of models) map[mod.id] = mod;
    return map;
  }, [models]);

  const equipmentMap = useMemo(() => {
    const map: Record<string, Equipment> = {};
    for (const item of inventory) map[item.id] = item;
    return map;
  }, [inventory]);

  // Precompute normalized lowercase search haystack once per inventory/catalog revision
  const searchIndexMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of inventory) {
      const catName = categoryMap[item.categoryId]?.name ?? '';
      const modName = modelMap[item.modelId]?.name ?? '';
      map.set(
        item.id,
        [
          item.name,
          item.id,
          item.inventoryNumber ?? '',
          item.serialNumber ?? '',
          item.location,
          catName,
          modName,
          item.notes ?? '',
        ]
          .join('\n')
          .toLowerCase()
      );
    }
    return map;
  }, [inventory, categoryMap, modelMap]);

  const pendingReviewModels = useMemo(
    () => models.filter((m) => m.needsAdminReview),
    [models]
  );

  // Single-pass status statistics calculation
  const stats = useMemo<InventoryStats>(() => {
    let overdue = 0;
    let needsCheck = 0;
    let needsRepair = 0;
    let outOfService = 0;
    let good = 0;

    for (const item of inventory) {
      switch (item.status) {
        case 'Overdue':
          overdue += 1;
          break;
        case 'Needs Check':
          needsCheck += 1;
          break;
        case 'Needs Repair':
          needsRepair += 1;
          break;
        case 'Out of Service':
          outOfService += 1;
          break;
        case 'Good':
          good += 1;
          break;
      }
    }

    const total = inventory.length;
    const readyRate =
      total > 0 ? Math.round(((total - outOfService - needsRepair) / total) * 100) : 100;
    return { total, overdue, needsCheck, needsRepair, outOfService, good, readyRate };
  }, [inventory]);

  const attentionItems = useMemo(() => {
    return inventory
      .filter((item) => item.status !== 'Good')
      .sort((a, b) => {
        const prioDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
        if (prioDiff !== 0) return prioDiff;
        const dateA = a.nextCheckDate ? new Date(a.nextCheckDate).getTime() : 0;
        const dateB = b.nextCheckDate ? new Date(b.nextCheckDate).getTime() : 0;
        return dateA - dateB;
      });
  }, [inventory]);

  const filteredInventory = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const correctedCodeQuery =
      q && /^[0-9a-z]{2,6}$/i.test(q) ? autoCorrectCodeChars(q).value.toLowerCase() : null;
    const hasCorrectedFallback = Boolean(correctedCodeQuery && correctedCodeQuery !== q);

    const matched = inventory.filter((item) => {
      if (statusFilter !== 'All' && item.status !== statusFilter) return false;
      if (categoryFilter !== 'All' && item.categoryId !== categoryFilter) return false;
      if (!q) return true;
      if ((searchIndexMap.get(item.id) ?? '').includes(q)) return true;
      if (hasCorrectedFallback && correctedCodeQuery) {
        return item.id.toLowerCase().includes(correctedCodeQuery);
      }
      return false;
    });

    return matched.sort((a, b) => {
      if (sortBy === 'priority') {
        const prioDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
        if (prioDiff !== 0) return prioDiff;
        const dateA = a.nextCheckDate
          ? new Date(a.nextCheckDate).getTime()
          : Number.MAX_SAFE_INTEGER;
        const dateB = b.nextCheckDate
          ? new Date(b.nextCheckDate).getTime()
          : Number.MAX_SAFE_INTEGER;
        return dateA - dateB;
      }
      if (sortBy === 'nextCheck') {
        const dateA = a.nextCheckDate
          ? new Date(a.nextCheckDate).getTime()
          : Number.MAX_SAFE_INTEGER;
        const dateB = b.nextCheckDate
          ? new Date(b.nextCheckDate).getTime()
          : Number.MAX_SAFE_INTEGER;
        return dateA - dateB;
      }
      if (sortBy === 'id') {
        return a.id.localeCompare(b.id, 'cs');
      }
      return a.name.localeCompare(b.name, 'cs');
    });
  }, [inventory, searchTerm, statusFilter, categoryFilter, sortBy, searchIndexMap]);

  // O(1) selection membership lookup
  const selectedIdSet = useMemo(() => new Set(selectedInventoryIds), [selectedInventoryIds]);

  const selectedInventoryItems = useMemo(
    () => inventory.filter((item) => selectedIdSet.has(item.id)),
    [inventory, selectedIdSet]
  );

  const sharedTasks = useMemo(
    () =>
      getSharedTasks(
        selectedInventoryItems.map((item) =>
          resolveEquipmentTasks(item, modelMap[item.modelId]?.periodicalChecks)
        )
      ),
    [selectedInventoryItems, modelMap]
  );

  const canBulkCheck = sharedTasks.length > 0;

  const allFilteredSelected =
    filteredInventory.length > 0 &&
    filteredInventory.every((item) => selectedIdSet.has(item.id));

  const someFilteredSelected =
    !allFilteredSelected && filteredInventory.some((item) => selectedIdSet.has(item.id));

  const toggleSelectItem = useCallback((id: string) => {
    setSelectedInventoryIds((prev) =>
      prev.includes(id) ? prev.filter((existing) => existing !== id) : [...prev, id]
    );
  }, []);

  const toggleSelectAllFiltered = useCallback(() => {
    const visibleIdSet = new Set(filteredInventory.map((item) => item.id));
    if (allFilteredSelected) {
      setSelectedInventoryIds((prev) => prev.filter((id) => !visibleIdSet.has(id)));
    } else {
      setSelectedInventoryIds((prev) => Array.from(new Set([...prev, ...visibleIdSet])));
    }
  }, [allFilteredSelected, filteredInventory]);

  const handleBulkCheckSubmit = async (logData: BulkCheckFormData) => {
    try {
      const result = await apiService.performBulkCheck(
        selectedInventoryItems.map((i) => i.id),
        logData
      );
      const updatedMap = new Map(result.updatedItems.map((item) => [item.id, item]));
      setInventory((prev) => prev.map((item) => updatedMap.get(item.id) ?? item));
      if (result.createdLogs.length > 0) {
        setRecentLogs((prev) => [...result.createdLogs, ...prev].slice(0, MAX_RECENT_LOGS));
      }
      setShowBulkCheckModal(false);
      setSelectedInventoryIds([]);
      const count = result.updatedCount;
      pushToast(
        'success',
        `Hromadná kontrola byla zapsána pro ${count} ${
          count === 1 ? 'položku' : count <= 4 ? 'položky' : 'položek'
        }.`
      );
    } catch (err) {
      pushToast('error', getErrorMessage(err, 'Nepodařilo se uložit hromadnou kontrolu.'));
    }
  };

  const openItemView = useCallback(
    (
      item: Equipment,
      tab: EquipmentDetailTab = 'overview',
      from?: 'dashboard' | 'inventory' | 'all-history' | 'qr-labels'
    ) => {
      const effectiveTab: EquipmentDetailTab =
        tab === 'edit' && !canEditEquipment ? 'overview' : tab;
      setSelectedItem(item);
      setItemTab(effectiveTab);
      if (from) setReturnView(from);
      setView('item');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [canEditEquipment]
  );

  const openAddView = (initialId?: string) => {
    if (!canEditEquipment) return;
    setPrefillAddId(initialId);
    setSelectedItem(null);
    setDuplicateSource(null);
    setView('add');
  };

  const openDuplicateView = (item: Equipment) => {
    if (!canEditEquipment) return;
    setPrefillAddId(undefined);
    setSelectedItem(null);
    setDuplicateSource(item);
    setView('add');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openModelInCatalog = (modelId: string) => {
    setCatalogEditModelId(modelId);
    setView('catalog');
  };

  const jumpToInventoryWithFilter = (filter: StatusFilter) => {
    setStatusFilter(filter);
    setCategoryFilter('All');
    setSearchTerm('');
    setView('inventory');
  };

  const resolveOrCreateGlobalModel = async (
    data: EquipmentFormData
  ): Promise<{ modelId: string; createdModel: GlobalEquipmentModel | null }> => {
    if (data.newModelName && isAdmin) {
      const created = await apiService.createModelFromCategoryDefaults({
        categoryId: data.categoryId,
        name: data.newModelName,
        manufacturer: data.newModelManufacturer,
        checkIntervalDays: data.maintenanceFrequency,
        createdByAdmin: true,
      });
      return { modelId: created.id, createdModel: created };
    }
    return { modelId: data.modelId, createdModel: null };
  };

  const handleAddEquipment = async (data: EquipmentFormData) => {
    if (!canEditEquipment) return;
    try {
      const { modelId, createdModel } = await resolveOrCreateGlobalModel(data);
      const now = new Date();
      const newItem: Equipment = {
        id: data.id,
        name: data.name,
        inventoryNumber: data.inventoryNumber,
        serialNumber: data.serialNumber,
        categoryId: data.categoryId,
        modelId,
        locationId: data.locationId ?? null,
        location: data.location,
        maintenanceFrequency: data.maintenanceFrequency,
        notes: data.notes,
        customChecks: data.customChecks ?? null,
        lastCheckDate: null,
        nextCheckDate: null,
        status: 'Needs Check',
        createdAt: now.toISOString(),
      };

      const saved = await apiService.saveEquipment(newItem);
      setInventory((prev) => [...prev, saved]);
      if (createdModel) {
        setModels((prev) =>
          prev.some((m) => m.id === createdModel.id) ? prev : [createdModel, ...prev]
        );
      }
      setPrefillAddId(undefined);
      setDuplicateSource(null);
      setView('inventory');

      if (createdModel) {
        const catName = categoryMap[createdModel.categoryId]?.name ?? 'kategorie';
        pushToast(
          'success',
          `Přidáno „${saved.name}“ a založen nový globální model „${createdModel.name}“ (${catName}).`
        );
        if (isAdmin) {
          setNewlyCreatedModelPrompt(createdModel);
        }
      } else {
        pushToast('success', `Vybavení „${saved.name}“ (${saved.id}) bylo přidáno.`);
      }
    } catch (err) {
      pushToast('error', getErrorMessage(err, 'Nepodařilo se uložit nové vybavení.'));
    }
  };

  const handleUpdateEquipment = async (data: EquipmentFormData) => {
    if (!selectedItem || !canEditEquipment) return;

    try {
      const { modelId, createdModel } = await resolveOrCreateGlobalModel(data);

      const updatedItem: Equipment = {
        ...selectedItem,
        id: data.id,
        name: data.name,
        inventoryNumber: data.inventoryNumber,
        serialNumber: data.serialNumber,
        categoryId: data.categoryId,
        modelId,
        locationId: data.locationId ?? null,
        location: data.location,
        maintenanceFrequency: data.maintenanceFrequency,
        notes: data.notes,
        customChecks: data.customChecks ?? null,
      };

      const oldId = selectedItem.id;
      const idWasRenamed = oldId !== updatedItem.id;
      let saved: Equipment;
      if (idWasRenamed) {
        if (!canChangeEquipmentCode) {
          pushToast(
            'error',
            'Změnu kódu (QR štítku) existujícího vybavení může provést pouze Technik nebo Admin.'
          );
          return;
        }
        saved = await apiService.renameEquipment(oldId, updatedItem);
      } else {
        saved = await apiService.saveEquipment(updatedItem);
      }

      setInventory((prev) => prev.map((item) => (item.id === oldId ? saved : item)));
      if (idWasRenamed) {
        setRecentLogs((prev) =>
          prev.map((log) => (log.equipmentId === oldId ? { ...log, equipmentId: saved.id } : log))
        );
        setSelectedInventoryIds((prev) => prev.map((id) => (id === oldId ? saved.id : id)));
      }
      if (createdModel) {
        setModels((prev) =>
          prev.some((m) => m.id === createdModel.id) ? prev : [createdModel, ...prev]
        );
      }

      setSelectedItem(saved);
      setItemTab('overview');
      setView('item');
      window.scrollTo({ top: 0, behavior: 'smooth' });

      if (createdModel && isAdmin) {
        setNewlyCreatedModelPrompt(createdModel);
      }
      if (idWasRenamed) {
        pushToast(
          'success',
          `Položka „${saved.name}“ byla aktualizována s novým kódem ${saved.id} — nezapomeňte vytisknout nový QR štítek.`
        );
      } else {
        pushToast('success', `Položka „${saved.name}“ byla aktualizována.`);
      }
    } catch (err) {
      pushToast('error', getErrorMessage(err, 'Nepodařilo se aktualizovat vybavení.'));
    }
  };

  const handlePerformCheck = async (logData: CheckFormData) => {
    if (!selectedItem) return;

    try {
      const { equipment: updatedItem, log: createdLog } = await apiService.recordEquipmentCheck(
        selectedItem.id,
        logData
      );
      setInventory((prev) =>
        prev.map((item) => (item.id === updatedItem.id ? updatedItem : item))
      );
      setRecentLogs((prev) => [createdLog, ...prev].slice(0, MAX_RECENT_LOGS));
      setSelectedItem(updatedItem);
      setItemHistoryNonce((n) => n + 1);
      setItemTab('overview');
      setView('item');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      pushToast(
        'success',
        `Kontrola pro „${updatedItem.name}“ uložena (${getStatusLabel(logData.statusAfter)}).`
      );
    } catch (err) {
      pushToast('error', getErrorMessage(err, 'Nepodařilo se uložit záznam kontroly.'));
    }
  };

  const handleSetTaskDate = async (taskId: string, lastDoneAt: string): Promise<boolean> => {
    if (!selectedItem || !canEditEquipment) return false;
    try {
      const updatedItem = await apiService.setTaskDate(selectedItem.id, { taskId, lastDoneAt });
      setInventory((prev) =>
        prev.map((item) => (item.id === updatedItem.id ? updatedItem : item))
      );
      setSelectedItem(updatedItem);
      pushToast('success', 'Datum posledního provedení bylo uloženo.');
      return true;
    } catch (err) {
      pushToast('error', getErrorMessage(err, 'Nepodařilo se uložit datum.'));
      return false;
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete || !canEditEquipment) return;
    const itemToDelete = pendingDelete;
    setPendingDelete(null);

    try {
      await apiService.archiveEquipment(itemToDelete.id);
      setInventory((prev) => prev.filter((item) => item.id !== itemToDelete.id));
      setRecentLogs((prev) =>
        prev.map((log) =>
          log.equipmentId === itemToDelete.id
            ? { ...log, equipmentName: itemToDelete.name, equipmentArchived: true }
            : log
        )
      );
      setSelectedInventoryIds((prev) => prev.filter((id) => id !== itemToDelete.id));
      setSelectedItem(null);
      setItemTab('overview');
      setView('inventory');
      pushToast('info', `Položka „${itemToDelete.name}“ byla vyřazena z inventáře. Historie kontrol zůstala zachována.`);
    } catch (err) {
      pushToast('error', getErrorMessage(err, 'Nepodařilo se vyřadit vybavení.'));
    }
  };

  const handleSaveGlobalModel = async (
    model: GlobalEquipmentModel,
    syncToUnits: boolean
  ) => {
    try {
      const saved = await apiService.saveModel(model, syncToUnits);
      setModels((prev) => {
        const exists = prev.some((m) => m.id === saved.id);
        return exists ? prev.map((m) => (m.id === saved.id ? saved : m)) : [saved, ...prev];
      });
      // Due dates follow the task intervals of the model
      if (user?.stationId) setInventory(await apiService.getInventory());
      pushToast(
        'success',
        `Globální model „${saved.name}“ uložen (${saved.periodicalChecks.length} kontrolních úkonů).`
      );
    } catch (err) {
      pushToast('error', getErrorMessage(err, 'Nepodařilo se uložit globální model.'));
    }
  };

  const handleDeleteGlobalModel = async (model: GlobalEquipmentModel) => {
    try {
      await apiService.deleteModel(model.id);
      setModels((prev) => prev.filter((m) => m.id !== model.id));
      pushToast('info', `Model „${model.name}“ byl odstraněn z globálního katalogu.`);
    } catch (err) {
      pushToast('error', getErrorMessage(err, 'Model nelze odstranit.'));
    }
  };

  const handleSaveCategory = async (category: EquipmentCategory) => {
    try {
      const saved = await apiService.saveCategory(category);
      setCategories((prev) => {
        const exists = prev.some((c) => c.id === saved.id);
        return exists ? prev.map((c) => (c.id === saved.id ? saved : c)) : [...prev, saved];
      });
      pushToast('success', `Kategorie „${saved.name}“ byla uložena.`);
    } catch (err) {
      pushToast('error', getErrorMessage(err, 'Nepodařilo se uložit kategorii.'));
    }
  };

  const handleImportCatalogCsv = async (
    incomingCategories: EquipmentCategory[],
    fileName: string
  ) => {
    try {
      const summary = await apiService.importGlobalCatalogCsv(incomingCategories);
      const [refreshedCategories, refreshedModels] = await Promise.all([
        apiService.getCategories(),
        apiService.getModels(),
      ]);
      setCategories(refreshedCategories);
      setModels(refreshedModels);
      if (user?.stationId) setInventory(await apiService.getInventory());
      pushToast(
        'success',
        `Katalog aktualizován z „${fileName}“ (${summary.categoryCount} kategorií, ${summary.ruleCount} pravidel).`
      );
    } catch (err) {
      const msg = getErrorMessage(err, 'Nepodařilo se importovat globální katalog z CSV.');
      pushToast('error', msg);
      throw new Error(msg);
    }
  };

  const handleScan = useCallback(
    (scannedId: string) => {
      setShowScanner(false);
      const normalized = scannedId.trim().toUpperCase();
      const foundExact = inventory.find((i) => i.id.toUpperCase() === normalized);
      if (foundExact) {
        openItemView(foundExact, 'overview', 'inventory');
        pushToast('info', `Načteno vybavení ${foundExact.id} — ${foundExact.name}.`);
        return;
      }

      const corrected = autoCorrectEquipmentId(normalized);
      if (corrected.wasCorrected) {
        const foundCorrected = inventory.find((i) => i.id.toUpperCase() === corrected.id);
        if (foundCorrected) {
          openItemView(foundCorrected, 'overview', 'inventory');
          pushToast(
            'info',
            `Načteno vybavení ${foundCorrected.id} — ${foundCorrected.name} (automaticky opraveno z ${normalized}).`
          );
          return;
        }
      }

      const effectiveId = corrected.wasCorrected ? corrected.id : normalized;
      const diag = diagnoseEquipmentId(effectiveId);
      if (diag.validStructured && canEditEquipment) {
        setUnknownScannedId(effectiveId);
      } else if (isValidEquipmentId(normalized) && !diag.validStructured) {
        pushToast(
          'error',
          corrected.wasCorrected
            ? `Kód „${normalized}“ (po opravě „${effectiveId}“) nebyl v inventáři nalezen a neprošel kontrolou formátu (možný překlep).`
            : `Kód „${normalized}“ nebyl v inventáři nalezen a neprošel kontrolou formátu (možný překlep).`
        );
      } else {
        pushToast('error', `Kód „${scannedId}“ neodpovídá žádné položce v inventáři.`);
      }
    },
    [inventory, canEditEquipment, openItemView, pushToast]
  );

  // Resolve QR deep-link (/item/XXXXXX or /?id=XXXXXX) once authenticated, onboarded, and data is loaded
  useEffect(() => {
    if (!pendingDeepLinkId || !user?.stationId || !dataLoaded) return;
    if (!stationSettings.onboardingCompleted && canManageStation) return;

    const targetId = pendingDeepLinkId;
    setPendingDeepLinkId(null);
    try {
      window.sessionStorage.removeItem('fireguard_pending_item_id');
    } catch {
      // Ignore storage restrictions
    }
    handleScan(targetId);
  }, [
    pendingDeepLinkId,
    user?.stationId,
    dataLoaded,
    stationSettings.onboardingCompleted,
    canManageStation,
    handleScan,
  ]);

  // Keep browser URL synchronized with /item/<ID> while viewing an item's unified detail page
  useEffect(() => {
    if (!user?.stationId) return;
    if (view === 'item' && selectedItem) {
      const targetPath = `/item/${encodeURIComponent(selectedItem.id)}`;
      if (window.location.pathname !== targetPath || window.location.search) {
        window.history.replaceState({}, '', targetPath);
      }
    } else if (
      !pendingDeepLinkId &&
      (window.location.pathname.startsWith('/item/') || window.location.search.includes('id='))
    ) {
      window.history.replaceState({}, '', '/');
    }
  }, [user?.stationId, view, selectedItem, pendingDeepLinkId]);

  const handleExportCsv = () => {
    if (filteredInventory.length === 0) {
      pushToast('info', 'Žádné položky k exportu.');
      return;
    }
    exportInventoryToCsv(
      filteredInventory,
      user?.stationName || 'jednotka',
      categoryMap,
      modelMap
    );
    pushToast('success', `Exportováno ${filteredInventory.length} položek do souboru CSV.`);
  };

  const handleNavigate = (nextView: AppView) => {
    setSelectedItem(null);
    setItemTab('overview');
    setView(nextView);
  };

  if (initializing) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex items-center gap-3 text-sm font-medium text-slate-500">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-red-600" />
          <span>Načítání PožárníEvidence...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginForm
        onPasswordLogin={handlePasswordLogin}
        onPasswordRegister={handlePasswordRegister}
        onGoogleSignIn={handleAppGoogleSignIn}
        loading={authLoading}
        externalError={authError}
        inviteToken={inviteToken}
        invitePreview={invitePreview}
        pendingItemId={pendingDeepLinkId}
      />
    );
  }

  const stationSwitchDialog = (
    <ConfirmDialog
      open={Boolean(stationSwitchInvite)}
      title="Přejít do jiné jednotky?"
      description={
        stationSwitchInvite
          ? `Máte pozvánku do jednotky „${stationSwitchInvite.stationName}“. Přijetím opustíte současnou jednotku „${user.stationName ?? ''}“.`
          : ''
      }
      confirmLabel="Přijmout pozvánku"
      cancelLabel="Zůstat"
      onConfirm={() => {
        const token = stationSwitchInvite?.token;
        setStationSwitchInvite(null);
        if (token) void handleAcceptPendingInvitation(token);
      }}
      onCancel={() => setStationSwitchInvite(null)}
    />
  );

  if (!user.stationId) {
    return (
      <>
        <UnassignedStationView
          user={user}
          pendingInvitations={pendingInvitationsForUser}
          onAcceptInvitation={handleAcceptPendingInvitation}
          onCreateOwnStation={handleCreateOwnStation}
          onLogout={handleLogout}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (!stationSettings.onboardingCompleted && canManageStation) {
    return (
      <>
        <StationOnboarding
          user={user}
          initialSettings={stationSettings}
          onComplete={handleSaveSettings}
          onLogout={handleLogout}
        />
        {stationSwitchDialog}
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <>
      <AppShell
        user={user}
        stationSettings={stationSettings}
        view={view}
        isAdmin={isAdmin}
        canManageStation={canManageStation}
        canEditEquipment={canEditEquipment}
        pendingReviewModelsCount={pendingReviewModels.length}
        dataError={dataError}
        onRetryLoadData={() => void loadData()}
        onNavigate={handleNavigate}
        onOpenScanner={() => setShowScanner(true)}
        onOpenAdd={() => openAddView()}
        onOpenSettings={() => setShowSettingsModal(true)}
        onOpenChangePassword={() => setShowChangePasswordModal(true)}
        onLogout={handleLogout}
      >
        {view === 'dashboard' && (
          <DashboardView
            user={user}
            stationSettings={stationSettings}
            isAdmin={isAdmin}
            canEditEquipment={canEditEquipment}
            stats={stats}
            modelsCount={models.length}
            pendingReviewModels={pendingReviewModels}
            attentionItems={attentionItems}
            recentLogs={recentLogs}
            categoryMap={categoryMap}
            equipmentMap={equipmentMap}
            onOpenQuickCheck={() => setShowQuickCheckPicker(true)}
            onOpenScanner={() => setShowScanner(true)}
            onOpenAdd={() => openAddView()}
            onOpenQrLabels={() => setView('qr-labels')}
            onOpenModelInCatalog={openModelInCatalog}
            onJumpToInventory={jumpToInventoryWithFilter}
            onOpenDetail={(item) => openItemView(item, 'overview', 'dashboard')}
            onOpenQrModal={(item) => openItemView(item, 'qr', 'dashboard')}
            onOpenCheck={(item) => openItemView(item, 'check', 'dashboard')}
            onOpenAllHistory={() => setView('all-history')}
          />
        )}

        {view === 'inventory' && (
          <InventoryView
            inventoryCount={inventory.length}
            filteredInventory={filteredInventory}
            categories={categories}
            categoryMap={categoryMap}
            modelMap={modelMap}
            canEditEquipment={canEditEquipment}
            searchTerm={searchTerm}
            onSearchTermChange={setSearchTerm}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            categoryFilter={categoryFilter}
            onCategoryFilterChange={setCategoryFilter}
            sortBy={sortBy}
            onSortByChange={setSortBy}
            selectedIdSet={selectedIdSet}
            selectedInventoryItems={selectedInventoryItems}
            canBulkCheck={canBulkCheck}
            allFilteredSelected={allFilteredSelected}
            someFilteredSelected={someFilteredSelected}
            onToggleSelectItem={toggleSelectItem}
            onToggleSelectAllFiltered={toggleSelectAllFiltered}
            onClearSelection={() => setSelectedInventoryIds([])}
            onOpenBulkCheck={() => setShowBulkCheckModal(true)}
            onExportCsv={handleExportCsv}
            onOpenQrLabels={() => setView('qr-labels')}
            onOpenAdd={() => openAddView()}
            onOpenDetail={(eq) => openItemView(eq, 'overview', 'inventory')}
            onOpenCheck={(eq) => openItemView(eq, 'check', 'inventory')}
            onOpenEdit={(eq) => openItemView(eq, 'edit', 'inventory')}
            onOpenHistory={(eq) => openItemView(eq, 'history', 'inventory')}
            onOpenQrModal={(eq) => openItemView(eq, 'qr', 'inventory')}
          />
        )}

        {view === 'catalog' && (
          <Suspense
            fallback={
              <div className="py-12 text-center text-sm text-slate-500">
                Načítání globálního katalogu...
              </div>
            }
          >
            <GlobalCatalog
              categories={categories}
              models={models}
              inventory={inventory}
              isAdmin={isAdmin}
              initialEditModelId={catalogEditModelId}
              onClearInitialEdit={() => setCatalogEditModelId(null)}
              onSaveModel={handleSaveGlobalModel}
              onDeleteModel={handleDeleteGlobalModel}
              onSaveCategory={handleSaveCategory}
              onImportCatalogCsv={handleImportCatalogCsv}
            />
          </Suspense>
        )}

        {view === 'team' && canManageStation && (
          <Suspense
            fallback={
              <div className="py-12 text-center text-sm text-slate-500">
                Načítání týmu jednotky...
              </div>
            }
          >
            <StationTeamView
              currentUser={user}
              stationName={stationSettings.stationName || user.stationName || ''}
              onNotify={pushToast}
            />
          </Suspense>
        )}

        {view === 'admin-users' && isAdmin && (
          <Suspense
            fallback={
              <div className="py-12 text-center text-sm text-slate-500">
                Načítání správy uživatelů...
              </div>
            }
          >
            <AdminUsersView
              currentUser={user}
              onNotify={pushToast}
              onSelfUpdated={async () => {
                await loadData();
              }}
            />
          </Suspense>
        )}

        {view === 'add' && canEditEquipment && (
          <EquipmentForm
            key={duplicateSource ? `dup-${duplicateSource.id}` : `add-${prefillAddId ?? 'new'}`}
            duplicateFrom={duplicateSource ?? undefined}
            initialId={prefillAddId}
            existingIds={inventory.map((i) => i.id)}
            categories={categories}
            models={models}
            stationLocations={stationSettings.locations}
            isAdmin={isAdmin}
            canManageLocations={canManageStation}
            canChangeCode={canChangeEquipmentCode}
            onSubmit={handleAddEquipment}
            onCancel={() => {
              setPrefillAddId(undefined);
              setDuplicateSource(null);
              setView('inventory');
            }}
            onEditModelInCatalog={openModelInCatalog}
            onManageLocations={canManageStation ? () => setShowSettingsModal(true) : undefined}
          />
        )}

        {view === 'item' && selectedItem && (
          <EquipmentDetailView
            equipment={selectedItem}
            activeTab={itemTab}
            onTabChange={(nextTab) => {
              if (nextTab === 'edit' && !canEditEquipment) return;
              setItemTab(nextTab);
            }}
            returnLabel={
              returnView === 'dashboard'
                ? 'Zpět na přehled'
                : returnView === 'all-history'
                  ? 'Zpět na protokol kontrol'
                  : returnView === 'qr-labels'
                    ? 'Zpět na QR štítky'
                    : 'Zpět do inventáře'
            }
            onBack={() => {
              setSelectedItem(null);
              setItemTab('overview');
              setView(returnView);
            }}
            stationName={stationSettings.stationName || user.stationName || ''}
            categories={categories}
            models={models}
            categoryMap={categoryMap}
            modelMap={modelMap}
            equipmentMap={equipmentMap}
            existingIds={inventory.map((i) => i.id)}
            stationLocations={stationSettings.locations}
            latestLog={recentLogs.find((log) => log.equipmentId === selectedItem.id) ?? null}
            historyRefreshNonce={itemHistoryNonce}
            defaultPerformer={user.name}
            isAdmin={isAdmin}
            canManageLocations={canManageStation}
            canEditEquipment={canEditEquipment}
            canChangeCode={canChangeEquipmentCode}
            warningDaysBeforeDue={stationSettings.warningDaysBeforeDue}
            onPerformCheck={handlePerformCheck}
            onSetTaskDate={handleSetTaskDate}
            onUpdateEquipment={handleUpdateEquipment}
            onDeleteEquipment={(item) => setPendingDelete(item)}
            onDuplicateEquipment={openDuplicateView}
            onEditModelInCatalog={openModelInCatalog}
            onManageLocations={canManageStation ? () => setShowSettingsModal(true) : undefined}
          />
        )}

        {view === 'all-history' && (
          <Suspense
            fallback={
              <div className="py-12 text-center text-sm text-slate-500">
                Načítání protokolu kontrol...
              </div>
            }
          >
            <MaintenanceHistory
              key="history-station-all"
              equipmentMap={equipmentMap}
              categoryMap={categoryMap}
              modelMap={modelMap}
              onSelectEquipment={(item) => openItemView(item, 'overview', 'all-history')}
            />
          </Suspense>
        )}

        {view === 'qr-labels' && (
          <Suspense
            fallback={
              <div className="py-12 text-center text-sm text-slate-500">
                Načítání archu QR štítků...
              </div>
            }
          >
            <QRLabelsSheet
              items={inventory}
              categoryMap={categoryMap}
              modelMap={modelMap}
              stationName={user.stationName || ''}
              onSelectEquipment={(item) => openItemView(item, 'qr', 'qr-labels')}
            />
          </Suspense>
        )}
      </AppShell>

      {/* Modals & Overlays */}
      {showScanner && (
        <Suspense fallback={null}>
          <Scanner
            inventory={inventory}
            categoryMap={categoryMap}
            modelMap={modelMap}
            existingIds={inventory.map((i) => i.id)}
            onScan={handleScan}
            onClose={() => setShowScanner(false)}
          />
        </Suspense>
      )}

      <QuickCheckModal
        open={showQuickCheckPicker}
        inventory={inventory}
        categoryMap={categoryMap}
        modelMap={modelMap}
        onSelectEquipment={(item) => {
          setShowQuickCheckPicker(false);
          openItemView(item, 'check', 'dashboard');
        }}
        onOpenScanner={() => {
          setShowQuickCheckPicker(false);
          setShowScanner(true);
        }}
        onAddEquipment={
          canEditEquipment
            ? () => {
                setShowQuickCheckPicker(false);
                openAddView();
              }
            : undefined
        }
        onClose={() => setShowQuickCheckPicker(false)}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete) && canEditEquipment}
        title="Vyřadit vybavení?"
        description={
          pendingDelete
            ? `Položka „${pendingDelete.name}“ (${pendingDelete.id}) zmizí z inventáře a nepůjde ji v aplikaci obnovit. Historie kontrol zůstane zachována.`
            : ''
        }
        confirmLabel="Vyřadit"
        cancelLabel="Zrušit"
        destructive
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        open={Boolean(unknownScannedId) && canEditEquipment}
        title="Vybavení nebylo nalezeno"
        description={
          unknownScannedId
            ? `Kód ${unknownScannedId} zatím není v inventáři evidován. Chcete s tímto ID založit novou položku?`
            : ''
        }
        confirmLabel="Přidat položku"
        cancelLabel="Zavřít"
        onConfirm={() => {
          const idToUse = unknownScannedId || undefined;
          setUnknownScannedId(null);
          openAddView(idToUse);
        }}
        onCancel={() => setUnknownScannedId(null)}
      />

      <ConfirmDialog
        open={Boolean(newlyCreatedModelPrompt)}
        title="Nastavit přesné kontroly nového modelu?"
        description={
          newlyCreatedModelPrompt
            ? `V globálním katalogu vznikl nový model „${newlyCreatedModelPrompt.name}“ s výchozími kontrolami kategorie. Chcete nyní jako správce zadat přesné periodické kontroly a údržbu pro tento model?`
            : ''
        }
        confirmLabel="Nastavit model"
        cancelLabel="Později"
        onConfirm={() => {
          const modelId = newlyCreatedModelPrompt?.id;
          setNewlyCreatedModelPrompt(null);
          if (modelId) openModelInCatalog(modelId);
        }}
        onCancel={() => setNewlyCreatedModelPrompt(null)}
      />

      {canManageStation && showSettingsModal && (
        <Suspense fallback={null}>
          <SettingsModal
            open={showSettingsModal}
            user={user}
            stationSettings={stationSettings}
            locationUsageCounts={inventory.reduce<Record<string, number>>((acc, item) => {
              if (item.locationId) {
                acc[item.locationId] = (acc[item.locationId] ?? 0) + 1;
              }
              return acc;
            }, {})}
            onSave={handleSaveSettings}
            onClose={() => setShowSettingsModal(false)}
          />
        </Suspense>
      )}

      {showChangePasswordModal && (
        <Suspense fallback={null}>
          <ChangePasswordModal
            open={showChangePasswordModal}
            onSubmit={handleChangePassword}
            onClose={() => setShowChangePasswordModal(false)}
          />
        </Suspense>
      )}

      {canEditEquipment && showBulkCheckModal && canBulkCheck && (
        <Suspense fallback={null}>
          <BulkCheckModal
            open={showBulkCheckModal && canBulkCheck}
            items={selectedInventoryItems}
            sharedTasks={sharedTasks}
            defaultPerformer={user.name}
            onSubmit={handleBulkCheckSubmit}
            onClose={() => setShowBulkCheckModal(false)}
          />
        </Suspense>
      )}

      {stationSwitchDialog}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
