import React, { useState } from 'react';
import {
  Download,
  Smartphone,
  Share,
  PlusSquare,
  X,
  Check,
  Copy,
  ExternalLink,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { PWA_APP_CATALOG } from '../types.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  compact?: boolean;
  module?: 'cliente' | 'motorizado';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  module = 'cliente',
}) => {
  const { canInstallNative, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [modalOpen, setModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  // Never show install button once opened in installed standalone mode
  if (isInstalled) return null;

  const appMeta = PWA_APP_CATALOG[module];
  const appUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${appMeta.path}`
      : appMeta.path;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isInAppBrowser = /FBAN|FBAV|Instagram|WhatsApp|Line|MicroMessenger|; wv\)/i.test(ua);
  const isPrivateDevPreview =
    typeof window !== 'undefined' && /^ais-dev-/i.test(window.location.hostname);

  const handleClick = async () => {
    setInstallError(null);
    // 1-tap native install directly from root or /?app=cliente — zero redirects!
    if (canInstallNative && !isInAppBrowser) {
      try {
        const accepted = await install();
        if (accepted) return;
      } catch {
        setInstallError(
          'No se pudo abrir el instalador automático. Sigue los 2 pasos rápidos de Chrome abajo.'
        );
      }
    }
    setModalOpen(true);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Clipboard blocked in sandboxed iframe
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center gap-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact
            ? 'bg-[#D94E28] px-3 py-1.5 text-xs text-white hover:bg-[#BF3F1D]'
            : 'bg-[#D94E28] px-3.5 py-2 text-xs text-white hover:bg-[#BF3F1D]'
        }`}
        title={`Instalar ${appMeta.shortName} en tu celular`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>Instalar App</span>
      </button>

      {modalOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E5E2DC] bg-white p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src={appMeta.icon192}
                  alt={appMeta.shortName}
                  className="h-14 w-14 rounded-2xl border border-[#E5E2DC] shadow-sm shrink-0"
                />
                <div>
                  <span className="inline-block text-[11px] font-semibold uppercase tracking-wide text-[#D94E28]">
                    App Oficial de Pedidos
                  </span>
                  <h3 className="font-display text-lg font-extrabold text-[#171614] leading-tight">
                    {appMeta.name}
                  </h3>
                  <p className="text-xs text-[#5C5852] mt-0.5">
                    Pide más rápido y rastrea tu Express en vivo
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-[#5C5852] hover:bg-[#F8F7F4]"
                aria-label="Cerrar instalador"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isInAppBrowser && (
              <div className="flex items-start gap-2.5 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-3 text-xs text-[#92400E]">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <p>
                  Estás en el navegador interno de WhatsApp/red social. Toca el menú <strong>⋮</strong> arriba y elige <strong>&ldquo;Abrir en Chrome&rdquo;</strong> para instalar la app sin errores.
                </p>
              </div>
            )}

            {isPrivateDevPreview && (
              <div className="flex items-start gap-2.5 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-3 text-xs text-[#92400E]">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <p>
                  <strong>Vista previa privada:</strong> Para instalarla como app en celulares Android usa el enlace público compartido (<strong>Share / Publish</strong>). En prueba puedes usar <strong>⋮ → Agregar a la pantalla principal → Crear acceso directo</strong>.
                </p>
              </div>
            )}

            {installError && (
              <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
                {installError}
              </div>
            )}

            {/* Primary 1-tap install button when available */}
            {canInstallNative && !isInAppBrowser ? (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const ok = await install();
                    if (ok) setModalOpen(false);
                  } catch {
                    setInstallError(
                      'No se pudo iniciar la instalación automática. Usa el menú ⋮ de Chrome → Instalar aplicación.'
                    );
                  }
                }}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#D94E28] py-3 px-4 text-sm font-bold text-white hover:bg-[#BF3F1D] transition-colors cursor-pointer"
              >
                <Download className="h-4 w-4" />
                Instalar {appMeta.shortName} ahora
              </button>
            ) : isInIframe ? (
              <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-[#171614]">
                  Abre {appMeta.shortName} directo en el navegador del celular:
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded-lg border border-[#E5E2DC] bg-white px-2.5 py-2 text-[11px] font-mono text-[#171614]">
                    {appUrl}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-xs font-semibold text-[#171614] hover:bg-[#EFECE6] shrink-0"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#15803D]" />
                        Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copiar
                      </>
                    )}
                  </button>
                </div>
                <a
                  href={appMeta.path}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#D94E28] py-2.5 px-4 text-xs font-bold text-white hover:bg-[#BF3F1D]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir {appMeta.shortName}
                </a>
              </div>
            ) : null}

            {/* Simple 2-step mobile instructions */}
            <div className="rounded-xl border border-[#E5E2DC] bg-[#FAF9F6] p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[#171614]">
                <Smartphone className="h-4 w-4 text-[#D94E28]" />
                {isIOS
                  ? 'Instalar en iPhone / iPad (2 pasos):'
                  : 'Instalar en Android o iPhone (2 pasos):'}
              </div>

              {isIOS ? (
                <ol className="space-y-2 text-xs text-[#5C5852]">
                  <li className="flex items-start gap-2">
                    <span className="font-mono font-bold text-[#171614]">1.</span>
                    <span className="flex items-center gap-1 flex-wrap">
                      Toca <Share className="h-3.5 w-3.5 inline text-[#2563EB]" />{' '}
                      <strong className="text-[#171614]">Compartir</strong> en la barra inferior de Safari.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono font-bold text-[#171614]">2.</span>
                    <span className="flex items-center gap-1 flex-wrap">
                      Toca <PlusSquare className="h-3.5 w-3.5 inline text-[#171614]" />{' '}
                      <strong className="text-[#171614]">Agregar a pantalla de inicio</strong> y confirma.
                    </span>
                  </li>
                </ol>
              ) : (
                <div className="space-y-2.5 text-xs text-[#5C5852]">
                  <div>
                    <p className="font-semibold text-[#171614]">Android (Google Chrome):</p>
                    <p>
                      Toca el menú <strong>⋮</strong> arriba a la derecha y elige{' '}
                      <strong>&ldquo;Instalar aplicación&rdquo;</strong> o{' '}
                      <strong>&ldquo;Agregar a la pantalla principal&rdquo;</strong>.
                    </p>
                  </div>
                  <div>
                    <p className="font-semibold text-[#171614]">iPhone / iPad (Safari):</p>
                    <p>
                      Toca <strong>Compartir</strong> y elige{' '}
                      <strong>&ldquo;Agregar a pantalla de inicio&rdquo;</strong>.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* OTA Auto-update assurance */}
            <div className="flex items-start gap-2.5 rounded-xl bg-[#DCFCE7]/55 border border-[#86EFAC] p-3 text-xs text-[#14532D]">
              <RefreshCw className="h-4 w-4 text-[#15803D] shrink-0 mt-0.5" />
              <p>
                <strong>Se actualiza sola:</strong> Cuando haya mejoras o nuevos platillos, solo verás un aviso rápido dentro de la app sin volver a descargarla.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
