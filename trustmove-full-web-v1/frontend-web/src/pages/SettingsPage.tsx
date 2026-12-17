import { useState, useEffect } from 'react';
import { Bell, FileText, ListChecks, Map, MessageCircle, Percent } from 'lucide-react';
import { PageHead, Tabs, useToast } from '../components/ui';
import { adminService } from '../services/admin.service';
import { useStore } from '../store/store';
import { FeeTab, WhatsAppTab } from '../components/settings/PlatformTabs';
import { LocationsSection, RegionsSection, ServiceTypesSection } from '../components/settings/catalogSections';
import { DocumentTypesSection, FormFieldsSection, NotificationTemplatesSection } from '../components/settings/adminSections';

type Tab = 'fee' | 'whatsapp' | 'catalogs' | 'docs' | 'forms' | 'rules';
type CatalogSub = 'services' | 'regions' | 'locations';

export default function SettingsPage() {
  const { hasRole } = useStore();
  const isSuperAdmin = hasRole('SUPER_ADMIN');
  const [tab, setTab] = useState<Tab>('fee');
  const [catalogSub, setCatalogSub] = useState<CatalogSub>('services');
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  useEffect(() => {
    if (!isSuperAdmin) return;
    let mounted = true;
    adminService
      .listSettings()
      .then((data) => {
        if (!mounted) return;
        const map: Record<string, string> = {};
        (data ?? []).forEach((s: any) => {
          if (!s?.key) return;
          const v = s.value;
          map[s.key] = typeof v === 'string' ? v : v == null ? '' : String(v);
        });
        setSettings(map);
      })
      .catch((e: any) => setError(e.message || 'Impossible de charger les réglages.'))
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => { mounted = false; };
  }, [isSuperAdmin]);

  const onSettingSaved = (key: string, value: string) =>
    setSettings((prev) => ({ ...prev, [key]: value }));

  if (!isSuperAdmin) {
    return (
      <>
        <PageHead title="Réglages" sub="Accès restreint" />
        <div className="card notice warn" style={{ padding: 24 }}>
          Cette page est réservée au SUPER_ADMIN.
        </div>
      </>
    );
  }

  if (loading) {
    return (
      <>
        <PageHead title="Réglages" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement des réglages…
        </div>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHead title="Réglages" sub="Paramètres de la plateforme" />
        <div className="card notice warn" style={{ padding: 24 }}>{error}</div>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="Réglages"
        sub="Gérez les paramètres et les référentiels de la plateforme TrustMove."
        right={<span className="hint">Les modifications sont enregistrées dans la configuration de la plateforme.</span>}
      />
      <Tabs value={tab} onChange={(t) => setTab(t)} items={[
        { id: 'fee', label: 'Redevances TrustMove', icon: <Percent size={15} /> },
        { id: 'whatsapp', label: 'WhatsApp', icon: <MessageCircle size={15} /> },
        { id: 'catalogs', label: 'Services & zones', icon: <Map size={15} /> },
        { id: 'docs', label: 'Types de documents', icon: <FileText size={15} /> },
        { id: 'forms', label: 'Champs des formulaires', icon: <ListChecks size={15} /> },
        { id: 'rules', label: 'Règles & notifications', icon: <Bell size={15} /> },
      ]} />

      {tab === 'fee' && <FeeTab settings={settings} onSaved={onSettingSaved} />}

      {tab === 'whatsapp' && <WhatsAppTab settings={settings} onSaved={onSettingSaved} />}

      {tab === 'catalogs' && (
        <>
          <Tabs value={catalogSub} onChange={(t) => setCatalogSub(t)} items={[
            { id: 'services', label: 'Types de services' },
            { id: 'regions', label: 'Régions' },
            { id: 'locations', label: 'Locations' },
          ]} />
          {catalogSub === 'services' && <ServiceTypesSection />}
          {catalogSub === 'regions' && <RegionsSection />}
          {catalogSub === 'locations' && <LocationsSection />}
        </>
      )}

      {tab === 'docs' && <DocumentTypesSection />}

      {tab === 'forms' && <FormFieldsSection />}

      {tab === 'rules' && (
        <div className="stack">
          <NotificationTemplatesSection />
          <div className="grid cols-2">
            <div className="card">
              <h3>Règles de validation des comptes</h3>
              <p className="hint">Les décisions de vérification prestataire se font depuis la page Transitaires (POST /admin/providers/verification).</p>
            </div>
            <div className="card">
              <h3>Envoi des notifications</h3>
              <p className="hint">L’envoi est géré par le backend (table notifications, endpoint /api/notifications). La modification d’un modèle ne déclenche jamais d’envoi.</p>
            </div>
          </div>
        </div>
      )}

      {toast.node}
    </>
  );
}
