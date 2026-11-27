import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendly = error.message || 'Ocurrió un error inesperado.';
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && parsed.operationType && parsed.error) {
        friendly = `Error de sincronización en nube (${parsed.operationType} en ${parsed.path || 'Firestore'}): ${parsed.error}`;
      }
    } catch {
      // Plain error string
    }
    return { hasError: true, message: friendly };
  }

  componentDidCatch(error: Error) {
    console.error('App ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F8F7F4] p-6">
          <div className="max-w-md w-full rounded-2xl border border-[#E5E2DC] bg-white p-6 space-y-4 shadow-sm">
            <div className="flex items-center gap-3 text-[#B91C1C]">
              <AlertCircle className="h-6 w-6 shrink-0" />
              <h2 className="font-display text-lg font-bold text-[#171614]">
                Se interrumpió la conexión
              </h2>
            </div>
            <p className="text-xs text-[#5C5852] leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-[#D94E28] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BF3F1D]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reintentar ahora
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
