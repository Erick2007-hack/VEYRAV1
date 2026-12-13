import { LogIn, LogOut, Menu, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import type { Moneda, Usuario } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

export type ActiveTab =
  | 'catalogo'
  | 'ordenes'
  | 'vendedor'
  | 'perfil'
  | 'como_funciona'
  | 'admin';

interface NavbarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  currency: Moneda;
  onChangeCurrency: (currency: Moneda) => void;
  usuario: Usuario | null;
  isAdmin?: boolean;
  onOpenAuth: () => void;
  onSignOut: () => void;
  activeOrdersCount: number;
}

export function Navbar({
  activeTab,
  onSelectTab,
  currency,
  onChangeCurrency,
  usuario,
  isAdmin,
  onOpenAuth,
  onSignOut,
  activeOrdersCount,
}: NavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const canSeeAdmin = Boolean(isAdmin ?? usuario?.rol === 'superadmin');

  const navItems: { id: ActiveTab; label: string; visible: boolean }[] = [
    { id: 'catalogo', label: 'Catálogo', visible: true },
    {
      id: 'ordenes',
      label: activeOrdersCount > 0 ? `Órdenes (${activeOrdersCount})` : 'Órdenes',
      visible: Boolean(usuario),
    },
    { id: 'vendedor', label: 'Vender', visible: true },
    { id: 'perfil', label: 'Billetera', visible: Boolean(usuario) },
    { id: 'como_funciona', label: 'Cómo funciona', visible: true },
    { id: 'admin', label: 'SuperAdmin', visible: canSeeAdmin },
  ];

  return (
    <header className="sticky top-0 z-40 bg-[#090D12]/95 backdrop-blur-md border-b border-white/10">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('catalogo')}
          className="flex items-center gap-2 text-lg sm:text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-500 text-slate-950 font-extrabold text-sm">
            V
          </span>
          <span>Veyra</span>
        </button>

        {/* Zone 2: Concise single-line navigation links */}
        <nav className="hidden lg:flex items-center gap-5 text-sm font-medium">
          {navItems
            .filter((item) => item.visible)
            .map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                    isActive
                      ? 'text-white border-emerald-400'
                      : 'text-slate-400 border-transparent hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
        </nav>

        {/* Zone 3: Global Currency Switcher + Install + Auth Primary Action */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <div
            className="flex items-center bg-[#111722] border border-white/10 rounded-lg p-0.5"
            role="group"
            aria-label="Selector de moneda"
          >
            <button
              type="button"
              onClick={() => onChangeCurrency('USD')}
              className={`px-2 sm:px-2.5 py-1 text-xs font-mono-tabular font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                currency === 'USD'
                  ? 'bg-[#F0B90B] text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              USD $
            </button>
            <button
              type="button"
              onClick={() => onChangeCurrency('COP')}
              className={`px-2 sm:px-2.5 py-1 text-xs font-mono-tabular font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                currency === 'COP'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              COP $
            </button>
          </div>

          <div className="hidden sm:block">
            <PWAInstallButton />
          </div>

          {usuario ? (
            <div className="hidden sm:flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => onSelectTab('perfil')}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#111722] border border-white/10 text-xs text-slate-200 hover:border-white/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {usuario.verificado && <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />}
                <span className="max-w-[110px] truncate font-medium">
                  {usuario.displayName || 'Usuario'}
                </span>
              </button>
              <button
                type="button"
                onClick={onSignOut}
                title="Cerrar sesión"
                className="p-2 rounded-lg border border-white/10 text-slate-400 hover:text-white hover:border-white/25 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              Entrar
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Menú"
            className="lg:hidden p-2 rounded-lg border border-white/10 text-slate-300 hover:text-white"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-white/10 bg-[#111722] px-4 py-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            {navItems
              .filter((item) => item.visible)
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`px-3 py-2 rounded-lg text-sm font-medium ${
                    activeTab === item.id
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  {item.label}
                </button>
              ))}
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-white/10">
            <PWAInstallButton />
            {usuario ? (
              <button
                type="button"
                onClick={() => {
                  onSignOut();
                  setMobileMenuOpen(false);
                }}
                className="inline-flex items-center gap-1.5 text-xs text-rose-400 font-medium py-1.5 px-2"
              >
                <LogOut className="w-3.5 h-3.5" />
                Cerrar sesión ({usuario.displayName})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onOpenAuth();
                  setMobileMenuOpen(false);
                }}
                className="inline-flex items-center gap-1.5 text-xs text-emerald-400 font-semibold py-1.5 px-2"
              >
                <LogIn className="w-3.5 h-3.5" />
                Iniciar sesión
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
