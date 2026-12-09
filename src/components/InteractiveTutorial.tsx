import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import type { ActiveTab } from '../types';

export interface TutorialStep {
  id: string;
  number: number;
  tab: ActiveTab;
  title: string;
  duration: string;
  screenLabel: string;
  visualAction: string;
  highlights: string[];
  narration: string;
}

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    id: 'intro',
    number: 1,
    tab: 'dashboard',
    title: 'Présentation générale & Alerte rouge de rupture',
    duration: '0:00 – 0:35',
    screenLabel: 'Tableau de bord & Bandeau supérieur',
    visualAction:
      'Montrer l’écran principal après connexion, le menu bleu marine à gauche, puis pointer la bannière rouge en haut si un article est en rupture ou sous son seuil.',
    highlights: [
      'Menu de navigation bleu marine à gauche pour accéder aux 9 modules',
      'Bannière rouge permanente en haut dès qu’un article atteint son seuil bas',
      'Bouton « Réapprovisionner » direct dans la bannière, qui disparaît uniquement après réapprovisionnement',
    ],
    narration:
      "Bienvenue dans StockPro Consommables, votre espace de gestion du stock, des équipements et de la facturation pour Toyota du Maroc Agadir. Après connexion sécurisée, vous retrouvez à gauche le menu complet de l'application. Tout en haut de l'écran, lorsqu'un consommable arrive à son seuil minimum ou passe en rupture, une bannière rouge reste affichée en permanence sur tous les onglets. Elle ne disparaît qu'une fois l'article réapprovisionné.",
  },
  {
    id: 'dashboard',
    number: 2,
    tab: 'dashboard',
    title: 'Tableau de bord',
    duration: '0:35 – 1:10',
    screenLabel: 'Onglet « Tableau de bord »',
    visualAction:
      'Parcourir les 4 cartes indicateurs en haut, puis descendre sur le bloc des articles en alerte et le tableau des derniers mouvements.',
    highlights: [
      '4 indicateurs clés : total références, alertes stock bas, valeur totale et activité mensuelle',
      'Accès en un clic au réapprovisionnement des articles critiques',
      'Aperçu immédiat des derniers mouvements enregistrés en temps réel',
    ],
    narration:
      "Le Tableau de bord vous donne une vision globale en un coup d'œil. En haut, quatre compteurs affichent le nombre de références en stock, les articles sous seuil, la valeur du stock et les mouvements du mois. Juste en dessous, vous visualisez les consommables à commander en priorité avec un bouton de réapprovisionnement rapide, ainsi que les derniers mouvements effectués dans l'atelier.",
  },
  {
    id: 'quick-move',
    number: 3,
    tab: 'quick-move',
    title: 'Mouvement rapide (Entrées & Sorties)',
    duration: '1:10 – 1:55',
    screenLabel: 'Onglet « Mouvement rapide »',
    visualAction:
      'Cliquer sur un article à gauche, basculer entre Sortie et Entrée, sélectionner un technicien ou fournisseur, saisir une quantité et montrer le bouton de validation.',
    highlights: [
      'Sélection rapide d’un consommable par recherche ou code article',
      'Choix simple entre Sortie atelier (technicien) et Entrée stock (fournisseur)',
      'Mise à jour instantanée du stock et disparition automatique de l’alerte rouge si le seuil est dépassé',
    ],
    narration:
      "L'onglet Mouvement rapide est l'écran le plus utilisé au quotidien. À gauche, choisissez le consommable concerné. À droite, sélectionnez Entrée pour un réapprovisionnement fournisseur ou Sortie lorsque vous remettez un produit à un technicien. Indiquez la quantité et le nom du technicien, puis validez : le stock est immédiatement mis à jour dans toute l'application.",
  },
  {
    id: 'stock',
    number: 4,
    tab: 'stock',
    title: 'Catalogue & Stock consommables',
    duration: '1:55 – 2:35',
    screenLabel: 'Onglet « Stock »',
    visualAction:
      'Montrer la barre de recherche, les filtres Tous / Stock bas / Rupture, le bouton Nouveau produit et les actions Modifier, Réapprovisionner et Exporter CSV.',
    highlights: [
      'Recherche instantanée par nom, code SKU, catégorie ou emplacement',
      'Filtres par état : Tous, Stock bas ou Rupture de stock',
      'Création, modification protégée par mot de passe et export CSV du stock',
    ],
    narration:
      "Dans l'onglet Stock, vous gérez l'ensemble de votre catalogue de consommables. Vous pouvez filtrer les articles en stock bas ou en rupture, rechercher un produit par son nom ou sa référence, et créer de nouveaux articles avec leur seuil d'alerte minimum, leur unité et leur prix unitaire. Les modifications et suppressions sont protégées par votre mot de passe pour sécuriser les données.",
  },
  {
    id: 'equipments',
    number: 5,
    tab: 'equipments',
    title: 'Équipements & Outils (Prêts techniciens)',
    duration: '2:35 – 3:25',
    screenLabel: 'Onglet « Équipements »',
    visualAction:
      'Passer sur les 3 sous-onglets (Prêts en cours, Catalogue équipements, Historique), puis ouvrir la fenêtre « Sortir un équipement » pour montrer la liste déroulante des techniciens.',
    highlights: [
      'Suivi en direct de quel technicien détient quel outil ou appareil de diagnostic',
      'Pointage rapide avec liste déroulante des techniciens et remplissage automatique du code',
      'Retour d’équipement en un clic avec contrôle de l’état (Bon, Maintenance, Endommagé)',
    ],
    narration:
      "L'onglet Équipements est dédié aux outils réutilisables et valises de diagnostic. Il est divisé en trois vues : les Prêts en cours pour savoir immédiatement qui détient quel matériel, le Catalogue des équipements pour suivre leur disponibilité et leur état, et l'Historique complet. Pour attribuer un outil, cliquez sur Sortir un équipement et choisissez simplement le technicien dans la liste déroulante. Au retour de l'outil, un clic suffit pour le remettre en stock.",
  },
  {
    id: 'supplier-invoices',
    number: 6,
    tab: 'supplier-invoices',
    title: 'Factures fournisseurs',
    duration: '3:25 – 4:05',
    screenLabel: 'Onglet « Factures fournisseurs »',
    visualAction:
      'Montrer le bouton Nouvelle facture fournisseur, l’ajout de lignes d’articles, puis l’aperçu détaillé d’une facture enregistrée.',
    highlights: [
      'Enregistrement des factures d’achat multi-articles avec prix et quantités',
      'Alimentation automatique du stock dès la validation de la facture',
      'Consultation, aperçu détaillé et archivage de toutes les factures d’achat',
    ],
    narration:
      "L'onglet Factures fournisseurs permet d'enregistrer vos réceptions et factures d'achat. Vous sélectionnez le fournisseur, ajoutez les consommables achetés avec leurs quantités et prix unitaires, et le total se calcule automatiquement. Lors de la validation, le stock de chaque article est automatiquement augmenté et la facture reste archivée et consultable à tout moment.",
  },
  {
    id: 'technician-invoices',
    number: 7,
    tab: 'technician-invoices',
    title: 'Factures techniciens & Export PDF',
    duration: '4:05 – 4:45',
    screenLabel: 'Onglet « Factures techniciens »',
    visualAction:
      'Montrer la sélection du technicien, le formulaire de création de facture, puis cliquer sur Aperçu et Télécharger PDF.',
    highlights: [
      'Édition des bons et factures de consommables attribués à chaque technicien',
      'Sélection rapide du technicien depuis la liste enregistrée ou ajout immédiat',
      'Génération et téléchargement direct de la facture propre au format PDF',
    ],
    narration:
      "Dans Factures techniciens, vous générez des justificatifs et factures détaillées des consommables remis à chaque technicien. Sélectionnez le technicien concerné, ajoutez les articles délivrés et enregistrez. Vous pouvez ensuite ouvrir l'aperçu et cliquer sur le bouton PDF pour télécharger immédiatement une facture propre et prête à imprimer ou à transmettre.",
  },
  {
    id: 'history',
    number: 8,
    tab: 'history',
    title: 'Historique complet des mouvements',
    duration: '4:45 – 5:15',
    screenLabel: 'Onglet « Historique »',
    visualAction:
      'Tester les filtres Tous / Entrées / Sorties, saisir un mot dans la recherche et pointer le bouton Export CSV.',
    highlights: [
      'Traçabilité chronologique de chaque entrée et sortie du magasin',
      'Filtres instantanés par type de mouvement, produit, technicien ou fournisseur',
      'Exportation rapide au format CSV pour ouverture dans Excel',
    ],
    narration:
      "L'onglet Historique conserve la trace complète de tous les mouvements de stock, du plus récent au plus ancien. Vous pouvez filtrer uniquement les entrées ou uniquement les sorties, rechercher un technicien, un fournisseur ou une référence précise, et exporter le tableau complet au format CSV pour vos analyses dans Excel.",
  },
  {
    id: 'reports',
    number: 9,
    tab: 'reports',
    title: 'Rapports mensuels & Graphiques',
    duration: '5:15 – 5:50',
    screenLabel: 'Onglet « Rapports mensuels »',
    visualAction:
      'Changer le mois sélectionné, montrer le graphique comparatif sur 6 mois, les classements techniciens/fournisseurs et le bouton Imprimer.',
    highlights: [
      'Bilan mensuel chiffré des entrées, sorties et coûts de consommation',
      'Graphique d’évolution sur les 6 derniers mois',
      'Répartition détaillée par technicien et par fournisseur, prête à imprimer',
    ],
    narration:
      "Les Rapports mensuels transforment vos saisies quotidiennes en tableaux de bord de gestion. Choisissez le mois souhaité pour consulter le volume des entrées et sorties, le graphique comparatif sur six mois, ainsi que le classement des consommations par technicien et par fournisseur. Un bouton d'impression vous permet de sortir un rapport mensuel clair pour la direction.",
  },
  {
    id: 'directory',
    number: 10,
    tab: 'directory',
    title: 'Répertoire & Paramètres',
    duration: '5:50 – 6:30',
    screenLabel: 'Onglet « Répertoire & Paramètres »',
    visualAction:
      'Montrer les paramètres de l’entreprise, le changement de mot de passe, puis les deux listes Techniciens et Fournisseurs.',
    highlights: [
      'Gestion centralisée des Techniciens (nom, code, spécialité) pour les listes déroulantes',
      'Gestion du carnet des Fournisseurs et de leurs coordonnées',
      'Modification du nom de l’entreprise, de la devise et du mot de passe d’accès',
    ],
    narration:
      "Enfin, l'onglet Répertoire et Paramètres centralise la configuration de votre espace. C'est ici que vous ajoutez ou modifiez vos techniciens et vos fournisseurs afin qu'ils apparaissent automatiquement dans toutes les listes déroulantes de l'application. Vous pouvez également y modifier le nom de l'établissement, la devise et votre mot de passe d'accès. Votre visite guidée est terminée : bonne utilisation de StockPro Consommables !",
  },
];

export function buildFullScriptText(): string {
  const header = [
    '====================================================================',
    'SCRIPT TUTORIEL VIDÉO (FRANÇAIS) — STOCKPRO CONSOMMABLES',
    'TOYOTA DU MAROC AGADIR',
    'Durée estimée : ~6 min 30',
    '====================================================================',
    '',
    'CONSEILS D’ENREGISTREMENT :',
    '- Utilisez Loom, OBS Studio ou l’enregistreur d’écran Windows (Win + G).',
    '- Vous pouvez aussi lancer le mode « Visite guidée auto » directement',
    '  dans l’application pour enregistrer automatiquement chaque écran.',
    '',
  ].join('\n');

  const body = TUTORIAL_STEPS.map((step) =>
    [
      `--------------------------------------------------------------------`,
      `SCÈNE ${step.number} / ${TUTORIAL_STEPS.length} — ${step.title.toUpperCase()} (${step.duration})`,
      `Écran à afficher : ${step.screenLabel}`,
      `Action à l'écran : ${step.visualAction}`,
      ``,
      `Voix off (texte à lire) :`,
      `« ${step.narration} »`,
      ``,
      `Points clés :`,
      ...step.highlights.map((h) => `  • ${h}`),
      ``,
    ].join('\n')
  ).join('\n');

  return `${header}\n${body}`;
}

function sanitizePdfText(value: string): string {
  return String(value ?? '')
    .replace(/[\u00A0\u202F\u2009]/g, ' ')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[—–]/g, '-')
    .replace(/…/g, '...')
    .replace(/·/g, '|');
}

function downloadScriptPdf() {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;
  const maxWidth = pageWidth - margin * 2;
  let y = 18;

  // Header band
  doc.setFillColor(14, 52, 130); // Royal Navy Blue
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setFillColor(225, 29, 46); // Toyota Crimson Red accent strip
  doc.rect(0, 28, pageWidth, 1.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(sanitizePdfText('Script Tutoriel Vidéo — StockPro Consommables'), margin, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    sanitizePdfText('TOYOTA DU MAROC AGADIR  ·  Guide complet en français (10 scènes · ~6 min 30)'),
    margin,
    21
  );

  y = 38;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 16) {
      doc.addPage();
      y = 18;
    }
  };

  for (const step of TUTORIAL_STEPS) {
    ensureSpace(46);

    // Scene title banner
    doc.setFillColor(235, 242, 252);
    doc.setDrawColor(191, 219, 254);
    doc.roundedRect(margin, y - 5, maxWidth, 10, 2, 2, 'FD');

    doc.setTextColor(11, 37, 89);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(sanitizePdfText(`Scène ${step.number} — ${step.title}`), margin + 3, y + 1.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(sanitizePdfText(step.duration), pageWidth - margin - 3, y + 1.5, { align: 'right' });

    y += 10;

    // Screen + Visual action
    doc.setTextColor(21, 71, 168);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(sanitizePdfText(`Écran : ${step.screenLabel}`), margin, y);
    y += 4.5;

    doc.setFont('helvetica', 'italic');
    doc.setTextColor(71, 91, 122);
    const actionLines = doc.splitTextToSize(sanitizePdfText(`Action : ${step.visualAction}`), maxWidth);
    ensureSpace(actionLines.length * 4.2 + 8);
    doc.text(actionLines, margin, y);
    y += actionLines.length * 4.2 + 2;

    // Voiceover text
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(11, 37, 89);
    doc.setFontSize(9.5);
    const narrationLines = doc.splitTextToSize(sanitizePdfText(`« ${step.narration} »`), maxWidth);
    ensureSpace(narrationLines.length * 4.6 + 8);
    doc.text(narrationLines, margin, y);
    y += narrationLines.length * 4.6 + 5;
  }

  doc.save('Script_Tutoriel_StockPro.pdf');
}

interface InteractiveTutorialProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (tab: ActiveTab) => void;
}

export function InteractiveTutorial({
  open,
  onClose,
  onNavigate,
}: InteractiveTutorialProps) {
  const [mode, setMode] = useState<'tour' | 'script'>('tour');
  const [stepIndex, setStepIndex] = useState(0);
  const [autoPlaying, setAutoPlaying] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [speechRate, setSpeechRate] = useState<number>(1);
  const [copied, setCopied] = useState(false);

  const autoTimerRef = useRef<number | null>(null);
  const speechSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  const currentStep = TUTORIAL_STEPS[stepIndex] ?? TUTORIAL_STEPS[0];

  const stopSpeechAndTimer = useCallback(() => {
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  // Sync app active tab with current tutorial step whenever tour is open
  useEffect(() => {
    if (!open || mode !== 'tour') return;
    onNavigate(currentStep.tab);
  }, [open, mode, currentStep.tab, onNavigate]);

  // Cleanup when modal/tour closes or unmounts
  useEffect(() => {
    if (!open) {
      stopSpeechAndTimer();
      setAutoPlaying(false);
    }
    return () => {
      stopSpeechAndTimer();
    };
  }, [open, stopSpeechAndTimer]);

  // Drive French narration and auto-advance when playing
  useEffect(() => {
    if (!open || mode !== 'tour') {
      stopSpeechAndTimer();
      return;
    }

    stopSpeechAndTimer();

    if (!autoPlaying) {
      return;
    }

    const advanceNext = () => {
      setStepIndex((prev) => {
        if (prev < TUTORIAL_STEPS.length - 1) {
          return prev + 1;
        }
        setAutoPlaying(false);
        return prev;
      });
    };

    if (voiceEnabled && speechSupported) {
      const utterance = new SpeechSynthesisUtterance(currentStep.narration);
      utterance.lang = 'fr-FR';
      utterance.rate = speechRate;

      // Prefer a French voice if available
      const voices = window.speechSynthesis.getVoices();
      const frVoice =
        voices.find((v) => v.lang.toLowerCase().startsWith('fr-fr')) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('fr'));
      if (frVoice) {
        utterance.voice = frVoice;
      }

      utterance.onend = () => {
        autoTimerRef.current = window.setTimeout(advanceNext, 900);
      };
      utterance.onerror = () => {
        autoTimerRef.current = window.setTimeout(advanceNext, 7500);
      };

      window.speechSynthesis.speak(utterance);
    } else {
      // Visual-only auto-advance (~8 seconds per step)
      autoTimerRef.current = window.setTimeout(advanceNext, 8000);
    }

    return () => {
      stopSpeechAndTimer();
    };
  }, [open, mode, stepIndex, autoPlaying, voiceEnabled, speechRate, speechSupported, currentStep.narration, stopSpeechAndTimer]);

  function handleSpeakOnce() {
    if (!speechSupported) return;
    stopSpeechAndTimer();
    const utterance = new SpeechSynthesisUtterance(currentStep.narration);
    utterance.lang = 'fr-FR';
    utterance.rate = speechRate;
    const voices = window.speechSynthesis.getVoices();
    const frVoice =
      voices.find((v) => v.lang.toLowerCase().startsWith('fr-fr')) ||
      voices.find((v) => v.lang.toLowerCase().startsWith('fr'));
    if (frVoice) utterance.voice = frVoice;
    window.speechSynthesis.speak(utterance);
  }

  function handleToggleAutoPlay() {
    if (autoPlaying) {
      stopSpeechAndTimer();
      setAutoPlaying(false);
    } else {
      if (stepIndex === TUTORIAL_STEPS.length - 1) {
        setStepIndex(0);
      }
      setAutoPlaying(true);
    }
  }

  function handleSelectStep(idx: number) {
    stopSpeechAndTimer();
    setStepIndex(idx);
  }

  function handleCopyScript() {
    const text = buildFullScriptText();
    const markCopied = () => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    };
    const fallbackCopy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        markCopied();
      } catch {
        // Ignore clipboard denial
      }
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(markCopied).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  function handleDownloadTxt() {
    const text = buildFullScriptText();
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Script_Tutoriel_StockPro.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  if (!open) return null;

  // MODE 2: Full Scene-by-Scene Script Modal
  if (mode === 'script') {
    return (
      <div className="fixed inset-0 z-50 bg-[#08225A]/55 flex items-center justify-center p-4 no-print">
        <div className="bg-white border border-[#2B59B0]/40 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
          <div className="px-6 py-4 bg-brand-royal text-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileText className="w-5 h-5 text-[#93C5FD] shrink-0" />
              <div className="min-w-0">
                <h2 className="font-display text-base font-semibold truncate">
                  Script vidéo complet en français (10 scènes)
                </h2>
                <p className="text-xs text-[#C7DCF8]">
                  Durée estimée : ~6 min 30 · Prêt à enregistrer sur Loom, OBS ou PowerPoint
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMode('tour')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B2559] bg-white hover:bg-[#EBF2FC] rounded-lg transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 text-[#E11D2E]" />
                <span>Visite guidée</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer"
                className="p-1.5 text-[#C7DCF8] hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Action Toolbar */}
          <div className="px-6 py-3 bg-[#F4F7FC] border-b border-[#D6E2F0] flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[#475B7A]">
              Cliquez sur une scène pour ouvrir directement l’écran correspondant dans l’application.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyScript}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] rounded-lg whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Script copié' : 'Copier le script'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadTxt}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Télécharger (.txt)</span>
              </button>
              <button
                type="button"
                onClick={downloadScriptPdf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Télécharger PDF</span>
              </button>
            </div>
          </div>

          {/* Script Content */}
          <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-[#F4F7FC]">
            {TUTORIAL_STEPS.map((step, idx) => (
              <div
                key={step.id}
                className="bg-white border border-[#D6E2F0] rounded-xl p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EBF1F8] pb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-xs font-semibold text-white bg-[#1547A8] px-2 py-0.5 rounded-md tabular-nums">
                      Scène {step.number}
                    </span>
                    <h3 className="font-display text-sm font-semibold text-[#0B2559]">
                      {step.title}
                    </h3>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xs text-[#5A6E8C] tabular-nums">
                      {step.duration}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setStepIndex(idx);
                        setMode('tour');
                        onNavigate(step.tab);
                      }}
                      className="text-xs font-semibold text-[#1547A8] hover:underline whitespace-nowrap"
                    >
                      Voir cet écran
                    </button>
                  </div>
                </div>

                <div className="text-xs text-[#475B7A] space-y-1">
                  <p>
                    <span className="font-semibold text-[#0B2559]">Écran :</span>{' '}
                    {step.screenLabel}
                  </p>
                  <p>
                    <span className="font-semibold text-[#0B2559]">À montrer :</span>{' '}
                    {step.visualAction}
                  </p>
                </div>

                <div className="bg-[#F4F7FC] border border-[#D6E2F0] rounded-lg p-3 text-sm text-[#0B2559] leading-relaxed">
                  « {step.narration} »
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // MODE 1: Non-blocking Floating Interactive Walkthrough Bar (shows live app screens!)
  const progressPercent = ((stepIndex + 1) / TUTORIAL_STEPS.length) * 100;

  return (
    <div
      role="dialog"
      aria-label="Tutoriel interactif StockPro"
      className="fixed bottom-4 end-4 start-4 lg:start-auto lg:w-[540px] z-50 bg-white border-2 border-[#1B57C4] rounded-xl shadow-2xl overflow-hidden no-print"
    >
      {/* Top Royal Navy Header */}
      <div className="px-4 py-3 bg-brand-royal text-white flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BookOpen className="w-4 h-4 text-[#93C5FD] shrink-0" />
          <span className="font-display text-sm font-semibold truncate">
            Tutoriel interactif · Étape {stepIndex + 1}/{TUTORIAL_STEPS.length}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              stopSpeechAndTimer();
              setAutoPlaying(false);
              setMode('script');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#0B2559] bg-white hover:bg-[#EBF2FC] rounded-md transition-colors whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-[#1547A8]" />
            <span>Script vidéo</span>
          </button>
          <button
            type="button"
            onClick={() => {
              stopSpeechAndTimer();
              setAutoPlaying(false);
              onClose();
            }}
            aria-label="Fermer le tutoriel"
            className="p-1 text-[#C7DCF8] hover:text-white rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Progress Line */}
      <div className="h-1 bg-[#EDF2FA]">
        <div
          className="h-full bg-[#E11D2E] transition-all duration-200"
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* Step Content */}
      <div className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-[#5A6E8C]">
              {currentStep.screenLabel} · {currentStep.duration}
            </p>
            <h3 className="font-display text-base font-semibold text-[#0B2559] mt-0.5">
              {currentStep.number}. {currentStep.title}
            </h3>
          </div>
          {speechSupported && (
            <button
              type="button"
              onClick={handleSpeakOnce}
              title="Lire l'explication à voix haute"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] rounded-lg shrink-0"
            >
              <Volume2 className="w-3.5 h-3.5 text-[#1547A8]" />
              <span>Écouter</span>
            </button>
          )}
        </div>

        {/* Spoken Caption Box */}
        <div className="bg-[#F4F7FC] border border-[#D6E2F0] rounded-lg p-3 text-sm text-[#0B2559] leading-relaxed max-h-32 overflow-y-auto">
          {currentStep.narration}
        </div>

        {/* Key Points */}
        <ul className="space-y-1 text-xs text-[#1E3A6E]">
          {currentStep.highlights.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <span className="text-[#E11D2E] font-bold leading-snug">•</span>
              <span className="leading-snug">{item}</span>
            </li>
          ))}
        </ul>

        {/* Quick Chapter Dots / Number Buttons */}
        <div className="flex flex-wrap items-center gap-1 pt-1">
          {TUTORIAL_STEPS.map((step, idx) => (
            <button
              key={step.id}
              type="button"
              onClick={() => handleSelectStep(idx)}
              title={`${step.number}. ${step.title}`}
              className={`w-7 h-7 rounded-md font-mono text-xs font-semibold transition-colors tabular-nums ${
                idx === stepIndex
                  ? 'bg-[#E11D2E] text-white'
                  : 'bg-white text-[#0B2559] border border-[#CBD8EA] hover:bg-[#EBF2FC]'
              }`}
            >
              {step.number}
            </button>
          ))}
        </div>

        {/* Playback & Navigation Controls */}
        <div className="pt-2 border-t border-[#D6E2F0] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleAutoPlay}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#E11D2E] hover:bg-[#C81425] rounded-lg transition-colors whitespace-nowrap"
            >
              {autoPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{autoPlaying ? 'Pause' : 'Lecture auto'}</span>
            </button>

            {speechSupported && (
              <>
                <button
                  type="button"
                  onClick={() => setVoiceEnabled((v) => !v)}
                  title={voiceEnabled ? 'Couper la voix' : 'Activer la voix française'}
                  className="p-2 text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] rounded-lg"
                >
                  {voiceEnabled ? (
                    <Volume2 className="w-4 h-4 text-[#1547A8]" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-[#7A8EA8]" />
                  )}
                </button>
                <select
                  aria-label="Vitesse de la voix"
                  value={speechRate}
                  onChange={(e) => setSpeechRate(Number(e.target.value))}
                  className="px-2 py-1.5 text-xs font-mono bg-[#F1F5FB] border border-[#CBD8EA] rounded-lg text-[#0B2559] focus:bg-white focus:outline-none focus:border-[#1B57C4]"
                >
                  <option value={0.9}>0.9x</option>
                  <option value={1}>1.0x</option>
                  <option value={1.15}>1.15x</option>
                </select>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                stopSpeechAndTimer();
                setAutoPlaying(false);
                setStepIndex(0);
              }}
              title="Recommencer au début"
              className="p-2 text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] rounded-lg"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={stepIndex === 0}
              onClick={() => handleSelectStep(Math.max(0, stepIndex - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] disabled:opacity-45 rounded-lg whitespace-nowrap"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Précédent</span>
            </button>
            <button
              type="button"
              disabled={stepIndex === TUTORIAL_STEPS.length - 1}
              onClick={() =>
                handleSelectStep(Math.min(TUTORIAL_STEPS.length - 1, stepIndex + 1))
              }
              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-[#0B2559] bg-white border border-[#CBD8EA] hover:bg-[#F1F5FB] disabled:opacity-45 rounded-lg whitespace-nowrap"
            >
              <span>Suivant</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
