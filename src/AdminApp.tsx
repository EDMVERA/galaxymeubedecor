import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Megaphone,
  Package,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sliders,
} from 'lucide-react';

interface ProductOverride {
  prix?: number;
  hidden?: boolean;
  description?: string;
}

interface SiteSettings {
  contactEmail: string;
  ordersEmail: string;
  supportEmail: string;
  whatsapp: string;
  phoneDisplay: string;
  whatsappCatalogue: string;
  showroomAddress: string;
  signature: string;
  horaires: string[];
  promoActive: boolean;
  promoMessage: string;
  promoHoursText: string;
  promoAutoHideSeconds: number;
  promoDiscountPercent: number;
  promoEndDate: string;
  creditMinMonths: number;
  creditMaxMonths: number;
  creditNote: string;
  productOverrides: Record<string, ProductOverride>;
  updatedAt: string;
}

interface CatalogItem {
  id: string;
  nom: string;
  categorie: string;
  prix: number;
  description: string;
  image: string;
}

type AdminTab = 'emails' | 'promo' | 'catalog' | 'security';

const formatFcfa = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} FCFA`;

export default function AdminApp() {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [usesEnvPasscode, setUsesEnvPasscode] = useState(false);
  const [ephemeralStorage, setEphemeralStorage] = useState(false);
  const [token, setToken] = useState<string>('');
  const [adminEmail, setAdminEmail] = useState<string>('');

  // Login / Setup states
  const [setupEmail, setSetupEmail] = useState('contact@galassymeubledecor.shop');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Settings & Catalog states
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [activeTab, setActiveTab] = useState<AdminTab>('emails');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Catalog search & filter
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogCat, setCatalogCat] = useState('Tout');

  // Password change states
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [changingPass, setChangingPass] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const showToast = (type: 'ok' | 'err', msg: string) => {
    setToast({ type, msg });
    window.setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 3600);
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/admin/auth-status', {
          credentials: 'same-origin',
        });
        const data = await res.json();
        if (!active) return;
        setSetupRequired(Boolean(data.setupRequired));
        setUsesEnvPasscode(Boolean(data.usesEnvPasscode));
        setEphemeralStorage(Boolean(data.ephemeralStorage));
        if (data.adminEmail) {
          setAdminEmail(data.adminEmail);
          setNewAdminEmail(data.adminEmail);
        }
        if (data.authenticated) {
          setToken('cookie-session');
          await loadProtectedSettings('');
        }
      } catch {
        if (active) setAuthError('Impossible de joindre le serveur d’administration.');
      } finally {
        if (active) setLoadingStatus(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const loadProtectedSettings = async (bearerToken: string) => {
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
    };
    if (bearerToken && bearerToken !== 'cookie-session') {
      headers.Authorization = `Bearer ${bearerToken}`;
    }
    const res = await fetch('/api/admin/settings', {
      credentials: 'same-origin',
      headers,
    });
    if (res.status === 401) {
      setToken('');
      showToast('err', 'Session expirée, veuillez vous reconnecter.');
      return;
    }
    if (!res.ok) {
      throw new Error('Erreur chargement paramètres');
    }
    const data = await res.json();
    setSettings(data.settings);
    setCatalog(Array.isArray(data.catalog) ? data.catalog : []);
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    if (passwordInput.length < 8) {
      setAuthError('Choisissez un mot de passe d’au moins 8 caractères.');
      return;
    }
    if (passwordInput !== confirmPasswordInput) {
      setAuthError('Les deux mots de passe ne correspondent pas.');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/setup', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          adminEmail: setupEmail.trim(),
          password: passwordInput,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Échec de la configuration.');
        return;
      }
      setToken(data.token || 'cookie-session');
      setAdminEmail(data.adminEmail);
      setNewAdminEmail(data.adminEmail);
      setSetupRequired(false);
      setPasswordInput('');
      setConfirmPasswordInput('');
      await loadProtectedSettings(data.token);
      showToast('ok', 'Compte administrateur créé et sécurisé.');
    } catch {
      setAuthError('Erreur réseau lors de la configuration.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ password: passwordInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Connexion refusée.');
        return;
      }
      setToken(data.token || 'cookie-session');
      setAdminEmail(data.adminEmail || '');
      setNewAdminEmail(data.adminEmail || '');
      setUsesEnvPasscode(Boolean(data.usesEnvPasscode));
      setPasswordInput('');
      await loadProtectedSettings(data.token);
    } catch {
      setAuthError('Erreur de connexion au serveur.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!settings || !token) return;
    setSaving(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (token !== 'cookie-session') headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (res.status === 401) {
        setToken('');
        showToast('err', 'Session expirée.');
        return;
      }
      if (!res.ok) {
        showToast('err', data.error || 'Impossible d’enregistrer.');
        return;
      }
      setSettings(data.settings);
      showToast('ok', 'Modifications publiées sur le site avec succès.');
    } catch {
      showToast('err', 'Erreur réseau lors de la sauvegarde.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = async () => {
    if (!token) return;
    setSaving(true);
    try {
      const headers: Record<string, string> = {
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (token !== 'cookie-session') headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/admin/reset-defaults', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
      });
      const data = await res.json();
      if (!res.ok) {
        showToast('err', data.error || 'Échec de la réinitialisation.');
        return;
      }
      setSettings(data.settings);
      setConfirmReset(false);
      showToast('ok', 'Paramètres restaurés aux valeurs d’origine.');
    } catch {
      showToast('err', 'Erreur réseau.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setChangingPass(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (token !== 'cookie-session') headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/admin/change-password', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({
          currentPassword: currPass,
          newPassword: newPass,
          adminEmail: newAdminEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast('err', data.error || 'Impossible de modifier les accès.');
        return;
      }
      setToken(data.token || 'cookie-session');
      setAdminEmail(data.adminEmail);
      setCurrPass('');
      setNewPass('');
      showToast('ok', 'Accès administrateur mis à jour.');
    } catch {
      showToast('err', 'Erreur réseau.');
    } finally {
      setChangingPass(false);
    }
  };

  const categories = useMemo(() => {
    const set = new Set<string>();
    catalog.forEach((p) => {
      if (p.categorie) set.add(p.categorie);
    });
    return ['Tout', ...Array.from(set)];
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return catalog.filter((item) => {
      if (catalogCat !== 'Tout' && item.categorie !== catalogCat) return false;
      if (!q) return true;
      return (
        item.id.toLowerCase().includes(q) ||
        item.nom.toLowerCase().includes(q) ||
        item.categorie.toLowerCase().includes(q)
      );
    });
  }, [catalog, catalogQuery, catalogCat]);

  const updateOverride = (id: string, patch: Partial<ProductOverride>) => {
    if (!settings) return;
    const prev = settings.productOverrides[id] || {};
    const merged: ProductOverride = { ...prev, ...patch };
    if (merged.prix === undefined && !merged.hidden && !merged.description) {
      const nextMap = { ...settings.productOverrides };
      delete nextMap[id];
      setSettings({ ...settings, productOverrides: nextMap });
      return;
    }
    setSettings({
      ...settings,
      productOverrides: {
        ...settings.productOverrides,
        [id]: merged,
      },
    });
  };

  if (loadingStatus) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="bg-white border border-black/10 rounded-2xl px-8 py-6 shadow-sm text-sm font-semibold text-[#5C564E]">
          Vérification de l’espace sécurisé GALASSY MEUBLE DÉCOR…
        </div>
      </div>
    );
  }

  // Unauthenticated gate (Setup OR Login)
  if (!token || !settings) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-5 bg-[#F5F1EA]">
        <div className="w-full max-w-md bg-white border border-black/10 rounded-3xl p-7 shadow-xl">
          <div className="flex items-center justify-between gap-4 mb-6">
            <div className="flex items-center gap-3">
              <img
                src="/images/logo_7aa46d4f.webp"
                alt="GMD"
                className="h-11 w-auto rounded-lg object-contain bg-[#111] p-1"
              />
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#8C6B30]">
                  Espace Administrateur
                </p>
                <h1 className="text-xl font-bold text-[#0F0E0D] leading-tight">
                  GALASSY MEUBLE DÉCOR
                </h1>
              </div>
            </div>
            <div className="w-10 h-10 rounded-full bg-[#F5F1EA] flex items-center justify-center text-[#8C6B30]">
              <Lock className="w-5 h-5" />
            </div>
          </div>

          {setupRequired ? (
            <form onSubmit={handleSetupSubmit} className="space-y-4">
              <div className="rounded-2xl bg-[#FAF6EE] border border-[#B8924A]/30 p-3.5 text-xs text-[#5C564E] leading-relaxed">
                <strong className="text-[#0F0E0D] block mb-1">
                  Première initialisation sécurisée
                </strong>
                Créez votre mot de passe administrateur (haché par scrypt sur le serveur). Une fois validé, cette étape est verrouillée.
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                  Email administrateur
                </label>
                <input
                  type="email"
                  required
                  value={setupEmail}
                  onChange={(e) => setSetupEmail(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 bg-white text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                  placeholder="contact@galassymeubledecor.shop"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                  Mot de passe administrateur (min. 8 caractères)
                </label>
                <div className="relative">
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl border border-black/15 bg-white text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                    placeholder="••••••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-[#5C564E]"
                    aria-label="Afficher le mot de passe"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                  Confirmer le mot de passe
                </label>
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={confirmPasswordInput}
                  onChange={(e) => setConfirmPasswordInput(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 bg-white text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                  placeholder="••••••••••••"
                />
              </div>

              {authError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-semibold text-red-700">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={authBusy}
                className="w-full min-h-[46px] rounded-xl bg-[#0F0E0D] hover:bg-[#2A2723] text-white font-bold text-sm transition cursor-pointer disabled:opacity-60"
              >
                {authBusy ? 'Activation…' : 'Activer l’espace administrateur'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <p className="text-sm text-[#5C564E]">
                Connectez-vous pour gérer les emails, les horaires, la barre de promotion et les tarifs du site.
              </p>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                  Mot de passe administrateur
                </label>
                <div className="relative">
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl border border-black/15 bg-white text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                    placeholder="Saisissez votre mot de passe"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-[#5C564E]"
                    aria-label="Afficher le mot de passe"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {authError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-semibold text-red-700">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={authBusy}
                className="w-full min-h-[46px] rounded-xl bg-[#0F0E0D] hover:bg-[#2A2723] text-white font-bold text-sm transition cursor-pointer disabled:opacity-60"
              >
                {authBusy ? 'Vérification…' : 'Se connecter'}
              </button>
            </form>
          )}

          <div className="mt-6 pt-4 border-t border-black/10 flex items-center justify-between text-xs text-[#5C564E]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#2F5233]" />
              Accès protégé
            </span>
            <a href="/" className="font-bold text-[#0F0E0D] hover:underline">
              ← Retour à la boutique
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F1EA] text-[#0F0E0D] pb-16">
      {/* Top Admin Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-black/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/images/logo_7aa46d4f.webp"
              alt="Logo GMD"
              className="h-10 w-auto rounded-lg bg-[#111] p-1"
            />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-extrabold tracking-tight">
                  Console Administration GMD
                </h1>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
                  <ShieldCheck className="w-3.5 h-3.5" /> Sécurisé
                </span>
              </div>
              <p className="text-xs text-[#5C564E]">
                {adminEmail || settings.contactEmail} · Dernière mise à jour :{' '}
                {new Date(settings.updatedAt).toLocaleString('fr-FR')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <a
              href="/"
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[42px] px-3.5 rounded-xl border border-black/15 bg-white hover:bg-[#FAF6EE] text-xs sm:text-sm font-bold inline-flex items-center gap-1.5"
            >
              <span>Voir le site</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={handleSaveSettings}
              disabled={saving}
              className="min-h-[42px] px-4 rounded-xl bg-[#0F0E0D] hover:bg-[#2A2723] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <Save className="w-4 h-4 text-[#E5C98E]" />
              <span>{saving ? 'Enregistrement…' : 'Enregistrer'}</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await fetch('/api/admin/logout', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'X-Requested-With': 'XMLHttpRequest' },
                  });
                } catch {
                  // ignore
                }
                setToken('');
                setSettings(null);
              }}
              className="min-h-[42px] px-3 rounded-xl border border-black/15 bg-white hover:bg-red-50 hover:text-red-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              title="Déconnexion"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Quitter</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-6">
        {ephemeralStorage && (
          <div className="mb-5 rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs sm:text-sm text-amber-900">
            <strong>Stockage temporaire détecté (Vercel sans base connectée) :</strong> ajoutez une base gratuite Upstash Redis depuis le Marketplace Vercel (<code className="font-bold">UPSTASH_REDIS_REST_URL</code> &amp; <code className="font-bold">UPSTASH_REDIS_REST_TOKEN</code>) ainsi que <code className="font-bold">ADMIN_PASSCODE</code> et <code className="font-bold">ADMIN_SESSION_SECRET</code> dans vos variables d’environnement Vercel pour conserver vos modifications durablement.
          </div>
        )}
        {/* Tabs */}
        <nav className="flex flex-wrap gap-2 mb-6" aria-label="Sections administrateur">
          {[
            { id: 'emails', label: 'Emails & Coordonnées', icon: Mail },
            { id: 'promo', label: 'Barre de promotion & Horaires', icon: Megaphone },
            { id: 'catalog', label: 'Tarifs & Produits', icon: Package },
            { id: 'security', label: 'Crédit & Sécurité', icon: KeyRound },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id as AdminTab)}
                className={`min-h-[44px] px-4 rounded-xl text-sm font-bold inline-flex items-center gap-2 transition cursor-pointer ${
                  active
                    ? 'bg-[#0F0E0D] text-white shadow-sm'
                    : 'bg-white text-[#5C564E] border border-black/10 hover:text-[#0F0E0D]'
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? 'text-[#E5C98E]' : ''}`} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        {/* TAB 1: EMAILS & COORDONNEES */}
        {activeTab === 'emails' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white rounded-2xl border border-black/10 p-6 shadow-sm space-y-4">
              <div className="flex items-center gap-2.5 pb-3 border-b border-black/10">
                <Mail className="w-5 h-5 text-[#8C6B30]" />
                <div>
                  <h2 className="text-base font-extrabold">Adresses Email du site</h2>
                  <p className="text-xs text-[#5C564E]">
                    Modifiez l’email public affiché sur la boutique et les emails de gestion.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                  Email de contact principal (affiché sur le site)
                </label>
                <input
                  type="email"
                  value={settings.contactEmail}
                  onChange={(e) => setSettings({ ...settings, contactEmail: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                  Email de réception des commandes
                </label>
                <input
                  type="email"
                  value={settings.ordersEmail}
                  onChange={(e) => setSettings({ ...settings, ordersEmail: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                  Email Service Client / SAV
                </label>
                <input
                  type="email"
                  value={settings.supportEmail}
                  onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                />
              </div>
            </section>

            <section className="bg-white rounded-2xl border border-black/10 p-6 shadow-sm space-y-4">
              <div className="flex items-center gap-2.5 pb-3 border-b border-black/10">
                <Sliders className="w-5 h-5 text-[#8C6B30]" />
                <div>
                  <h2 className="text-base font-extrabold">Showroom, Téléphone &amp; Horaires</h2>
                  <p className="text-xs text-[#5C564E]">
                    Coordonnées synchronisées sur tout le site et les liens WhatsApp.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                    Numéro WhatsApp (chiffres)
                  </label>
                  <input
                    type="text"
                    value={settings.whatsapp}
                    onChange={(e) =>
                      setSettings({ ...settings, whatsapp: e.target.value.replace(/[^\d]/g, '') })
                    }
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                    Téléphone affiché
                  </label>
                  <input
                    type="text"
                    value={settings.phoneDisplay}
                    onChange={(e) => setSettings({ ...settings, phoneDisplay: e.target.value })}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                  Adresse du Showroom
                </label>
                <input
                  type="text"
                  value={settings.showroomAddress}
                  onChange={(e) => setSettings({ ...settings, showroomAddress: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                  Horaires du showroom (1 ligne par plage horaire)
                </label>
                <textarea
                  rows={3}
                  value={settings.horaires.join('\n')}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      horaires: e.target.value.split('\n').map((s) => s.trimStart()),
                    })
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-black/15 text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                  placeholder="Lundi - Dimanche : 07h30 – 21h00"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                  Signature de marque
                </label>
                <input
                  type="text"
                  value={settings.signature}
                  onChange={(e) => setSettings({ ...settings, signature: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                />
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: BARRE DE PROMOTION */}
        {activeTab === 'promo' && (
          <div className="space-y-6">
            <section className="bg-white rounded-2xl border border-black/10 p-6 shadow-sm space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-black/10">
                <div className="flex items-center gap-2.5">
                  <Megaphone className="w-5 h-5 text-[#8C6B30]" />
                  <div>
                    <h2 className="text-base font-extrabold">
                      Barre de promotion défilante en haut du site
                    </h2>
                    <p className="text-xs text-[#5C564E]">
                      Défile en continu à l’ouverture avec les horaires, puis disparaît automatiquement après quelques secondes.
                    </p>
                  </div>
                </div>
                <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={settings.promoActive}
                    onChange={(e) => setSettings({ ...settings, promoActive: e.target.checked })}
                    className="w-5 h-5 accent-[#0F0E0D]"
                  />
                  <span className="text-sm font-bold">
                    {settings.promoActive ? 'Barre activée' : 'Barre masquée'}
                  </span>
                </label>
              </div>

              {/* Miniature Preview */}
              <div className="rounded-xl overflow-hidden border border-black/10">
                <div className="bg-gradient-to-r from-[#7F1D1D] via-[#B3202A] to-[#14532D] text-white px-4 py-2.5 text-xs sm:text-sm font-bold flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3 truncate">
                    <span className="text-[#E5C98E]">❄</span>
                    <span className="truncate">
                      {settings.promoDiscountPercent > 0
                        ? `GALASSY MEUBLE DÉCOR — -${settings.promoDiscountPercent} % · ${settings.promoMessage}`
                        : settings.promoMessage}
                    </span>
                    {settings.promoHoursText && (
                      <>
                        <span className="text-[#E5C98E]">•</span>
                        <span className="text-[#FAF6EE]">{settings.promoHoursText}</span>
                      </>
                    )}
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-[#E5C98E] text-[#0F0E0D] text-xs font-extrabold">
                    Voir la collection
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                    Message principal défilant
                  </label>
                  <input
                    type="text"
                    value={settings.promoMessage}
                    onChange={(e) => setSettings({ ...settings, promoMessage: e.target.value })}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                    Heures d’ouverture affichées dans la barre
                  </label>
                  <input
                    type="text"
                    value={settings.promoHoursText}
                    onChange={(e) => setSettings({ ...settings, promoHoursText: e.target.value })}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                    placeholder="Ouvert tous les jours : 07h30 – 21h00"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" /> Disparition automatique après (secondes)
                    </span>
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      min={0}
                      max={30}
                      value={settings.promoAutoHideSeconds}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          promoAutoHideSeconds: Number(e.target.value) || 0,
                        })
                      }
                      className="flex-1 accent-[#0F0E0D]"
                    />
                    <span className="min-w-[82px] text-right text-sm font-extrabold">
                      {settings.promoAutoHideSeconds === 0
                        ? 'Reste fixe'
                        : `${settings.promoAutoHideSeconds} s`}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                    Remise catalogue globale (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    value={settings.promoDiscountPercent}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        promoDiscountPercent: Math.max(
                          0,
                          Math.min(90, Number(e.target.value) || 0)
                        ),
                      })
                    }
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium focus:outline-none focus:border-[#B8924A]"
                  />
                </div>
              </div>
            </section>
          </div>
        )}

        {/* TAB 3: CATALOGUE & TARIFS */}
        {activeTab === 'catalog' && (
          <section className="bg-white rounded-2xl border border-black/10 p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-black/10">
              <div>
                <h2 className="text-base font-extrabold">Gestion rapide des prix &amp; visibilité</h2>
                <p className="text-xs text-[#5C564E]">
                  Ajustez le prix ou masquez temporairement n’importe quel meuble ({catalog.length} modèles). N’oubliez pas de cliquer sur « Enregistrer ».
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#5C564E] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={catalogQuery}
                    onChange={(e) => setCatalogQuery(e.target.value)}
                    placeholder="Rechercher code ou type…"
                    className="min-h-[42px] pl-9 pr-3 rounded-xl border border-black/15 text-sm focus:outline-none focus:border-[#B8924A]"
                  />
                </div>
                <select
                  value={catalogCat}
                  onChange={(e) => setCatalogCat(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl border border-black/15 text-sm font-semibold bg-white"
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-black/10 text-xs uppercase tracking-wider text-[#5C564E]">
                    <th className="py-2.5 pr-3">Meuble</th>
                    <th className="py-2.5 px-3">Catégorie</th>
                    <th className="py-2.5 px-3">Prix de base</th>
                    <th className="py-2.5 px-3">Prix modifié (FCFA)</th>
                    <th className="py-2.5 pl-3 text-right">Visibilité</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5">
                  {filteredCatalog.slice(0, 60).map((item) => {
                    const ov = settings.productOverrides[item.id] || {};
                    const isHidden = Boolean(ov.hidden);
                    return (
                      <tr key={item.id} className="hover:bg-[#FAF6EE]/60">
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-3">
                            {item.image && (
                              <img
                                src={`/${item.image}`}
                                alt={item.nom}
                                className="w-11 h-11 rounded-lg object-cover bg-[#EFE9DE] shrink-0"
                                loading="lazy"
                              />
                            )}
                            <div>
                              <div className="font-bold">{item.nom}</div>
                              <div className="text-xs text-[#5C564E]">{item.id}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-xs font-semibold text-[#5C564E]">
                          {item.categorie}
                        </td>
                        <td className="py-2.5 px-3 font-medium tabular-nums">
                          {formatFcfa(item.prix)}
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="number"
                            min={100}
                            step={500}
                            placeholder={String(item.prix)}
                            value={ov.prix ?? ''}
                            onChange={(e) => {
                              const raw = e.target.value;
                              updateOverride(item.id, {
                                prix: raw === '' ? undefined : Number(raw),
                              });
                            }}
                            className="w-36 min-h-[38px] px-2.5 rounded-lg border border-black/15 text-sm font-bold tabular-nums focus:outline-none focus:border-[#B8924A]"
                          />
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => updateOverride(item.id, { hidden: !isHidden })}
                            className={`min-h-[36px] px-3 rounded-lg text-xs font-bold cursor-pointer border ${
                              isHidden
                                ? 'bg-red-50 border-red-200 text-red-700'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            }`}
                          >
                            {isHidden ? 'Masqué' : 'Visible'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredCatalog.length > 60 && (
                <p className="text-xs text-[#5C564E] mt-3">
                  Affichage limité aux 60 premiers résultats. Utilisez la recherche pour cibler un modèle précis.
                </p>
              )}
            </div>
          </section>
        )}

        {/* TAB 4: CREDIT & SECURITE */}
        {activeTab === 'security' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white rounded-2xl border border-black/10 p-6 shadow-sm space-y-4">
              <div className="flex items-center gap-2.5 pb-3 border-b border-black/10">
                <Sliders className="w-5 h-5 text-[#8C6B30]" />
                <div>
                  <h2 className="text-base font-extrabold">Paramètres de paiement échelonné (1/3)</h2>
                  <p className="text-xs text-[#5C564E]">
                    Contrôlez la durée affichée dans les simulateurs du site.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                    Durée min. (mois)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={settings.creditMinMonths}
                    onChange={(e) =>
                      setSettings({ ...settings, creditMinMonths: Number(e.target.value) || 1 })
                    }
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                    Durée max. (mois)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={settings.creditMaxMonths}
                    onChange={(e) =>
                      setSettings({ ...settings, creditMaxMonths: Number(e.target.value) || 6 })
                    }
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                  Note affichée sous le simulateur
                </label>
                <textarea
                  rows={2}
                  value={settings.creditNote}
                  onChange={(e) => setSettings({ ...settings, creditNote: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-black/15 text-sm font-medium"
                />
              </div>

              <div className="pt-3 border-t border-black/10">
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="min-h-[42px] px-4 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Réinitialiser les paramètres du site</span>
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-red-700">Confirmer la réinitialisation ?</span>
                    <button
                      type="button"
                      onClick={handleResetDefaults}
                      className="min-h-[38px] px-3 rounded-lg bg-red-600 text-white text-xs font-bold cursor-pointer"
                    >
                      Oui, restaurer
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="min-h-[38px] px-3 rounded-lg border border-black/15 text-xs font-bold cursor-pointer"
                    >
                      Annuler
                    </button>
                  </div>
                )}
              </div>
            </section>

            <section className="bg-white rounded-2xl border border-black/10 p-6 shadow-sm space-y-4">
              <div className="flex items-center gap-2.5 pb-3 border-b border-black/10">
                <KeyRound className="w-5 h-5 text-[#8C6B30]" />
                <div>
                  <h2 className="text-base font-extrabold">Sécurité de l’espace administrateur</h2>
                  <p className="text-xs text-[#5C564E]">
                    Sessions signées en mémoire, protection anti-force brute et hachage serveur.
                  </p>
                </div>
              </div>

              {usesEnvPasscode ? (
                <div className="rounded-2xl bg-[#FAF6EE] border border-[#B8924A]/30 p-4 text-xs text-[#5C564E] leading-relaxed">
                  L’accès administrateur est géré par la variable secrète serveur <code className="font-bold text-[#0F0E0D]">ADMIN_PASSCODE</code>. Pour la modifier, mettez à jour votre secret dans les paramètres d’hébergement.
                </div>
              ) : (
                <form onSubmit={handleChangePassword} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                      Email du compte administrateur
                    </label>
                    <input
                      type="email"
                      required
                      value={newAdminEmail}
                      onChange={(e) => setNewAdminEmail(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                      Mot de passe actuel
                    </label>
                    <input
                      type="password"
                      required
                      value={currPass}
                      onChange={(e) => setCurrPass(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[#5C564E] mb-1.5">
                      Nouveau mot de passe (optionnel, min. 8 car.)
                    </label>
                    <input
                      type="password"
                      minLength={8}
                      value={newPass}
                      onChange={(e) => setNewPass(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/15 text-sm font-medium"
                      placeholder="Laisser vide pour ne changer que l’email"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={changingPass}
                    className="min-h-[44px] px-5 rounded-xl bg-[#0F0E0D] hover:bg-[#2A2723] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
                  >
                    {changingPass ? 'Mise à jour…' : 'Mettre à jour mes identifiants'}
                  </button>
                </form>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-lg text-sm font-bold flex items-center gap-2 ${
            toast.type === 'ok'
              ? 'bg-[#0F0E0D] text-white border border-[#B8924A]/50'
              : 'bg-red-700 text-white'
          }`}
        >
          {toast.type === 'ok' && <CheckCircle2 className="w-4 h-4 text-[#E5C98E]" />}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
