import React, { useEffect } from 'react';
import { Outlet, Link, useLocation } from 'react-router-dom';
import useDashboardStore from './store/useDashboardStore';
import { Activity, Radio, AlertTriangle, Settings, Phone } from 'lucide-react';

export default function Layout() {
  const { connectWS, disconnectWS, wsStatus, mockDataStream } = useDashboardStore();
  const location = useLocation();

  useEffect(() => {
    connectWS();
    // Start mock data for visual demonstration
    mockDataStream();
    return () => disconnectWS();
  }, [connectWS, disconnectWS, mockDataStream]);

  return (
    <div className="flex h-screen overflow-hidden bg-slate-950 text-slate-200">
      {/* Sidebar */}
      <aside className="w-64 border-r border-slate-800 bg-slate-900/50 backdrop-blur-xl flex flex-col">
        <div className="p-6 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center shadow-[0_0_20px_rgba(59,130,246,0.3)]">
              <Activity className="text-white w-6 h-6" />
            </div>
            <div>
              <h1 className="font-bold text-lg leading-tight text-white tracking-tight">REVI</h1>
              <p className="text-xs text-slate-400 font-medium tracking-wide">COMMAND CENTER</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-4 space-y-2">
          <NavItem to="/" icon={<Radio size={20} />} label="Live Radar" active={location.pathname === '/'} />
          <NavItem to="/history" icon={<Phone size={20} />} label="Call Archive" active={location.pathname.startsWith('/history')} />
          <NavItem to="/alerts" icon={<AlertTriangle size={20} />} label="System Alerts" active={location.pathname.startsWith('/alerts')} />
          <NavItem to="/settings" icon={<Settings size={20} />} label="Settings" active={location.pathname.startsWith('/settings')} />
        </nav>

        <div className="p-6 border-t border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-400">System Status</span>
            <div className="flex items-center gap-2">
              <span className="text-xs uppercase tracking-wider font-bold text-slate-300">{wsStatus}</span>
              <div className={`w-2.5 h-2.5 rounded-full ${wsStatus === 'connected' ? 'bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.5)]' : 'bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.5)] animate-pulse'}`} />
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col overflow-hidden relative">
        {/* Background glow effects */}
        <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-blue-500/10 rounded-full blur-[120px] pointer-events-none" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-purple-500/10 rounded-full blur-[120px] pointer-events-none" />
        
        <div className="flex-1 overflow-y-auto z-10 p-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

function NavItem({ to, icon, label, active }) {
  return (
    <Link
      to={to}
      className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-all duration-200 ${
        active 
          ? 'bg-blue-500/10 text-blue-400 font-medium' 
          : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
      }`}
    >
      {icon}
      <span>{label}</span>
    </Link>
  );
}
