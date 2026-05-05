import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import useDashboardStore from '../store/useDashboardStore';
import { Users, Clock, AlertOctagon, Activity } from 'lucide-react';

export default function Dashboard() {
  const callsMap = useDashboardStore(state => state.calls);
  const metrics = useDashboardStore(state => state.metrics);
  
  // Convert Map to Array and sort by severity descending
  const activeCalls = useMemo(() => {
    return Array.from(callsMap.values()).sort((a, b) => b.currentSeverity - a.currentSeverity);
  }, [callsMap]);

  // Group by priority
  const groupedCalls = useMemo(() => {
    const groups = { critical: [], high: [], medium: [], low: [] };
    activeCalls.forEach(call => {
      if (groups[call.priority]) {
        groups[call.priority].push(call);
      }
    });
    return groups;
  }, [activeCalls]);

  return (
    <div className="space-y-8 pb-12">
      <header className="mb-8">
        <h1 className="text-3xl font-extrabold text-white tracking-tight">Live Radar</h1>
        <p className="text-slate-400 mt-2">Real-time emergency voice intelligence feed</p>
      </header>

      {/* Metrics Row */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <StatCard title="Active Calls" value={activeCalls.length} icon={<Users size={20} />} trend="+12%" />
        <StatCard title="Avg Latency" value={`${metrics.avgLatency || '< 2'} s`} icon={<Clock size={20} />} />
        <StatCard title="Critical Queue" value={metrics.queueSizes.critical} icon={<AlertOctagon size={20} />} color="red" />
        <StatCard title="Processing Load" value="42%" icon={<Activity size={20} />} color="blue" />
      </div>

      {/* Main Grid Area */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-8">
        
        {/* Left Col: Priority Queue */}
        <div className="xl:col-span-1 space-y-6">
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            Priority Queue
          </h2>
          
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl overflow-hidden backdrop-blur-md">
            <QueueSection title="Critical" calls={groupedCalls.critical} color="bg-red-500" />
            <QueueSection title="High" calls={groupedCalls.high} color="bg-orange-500" />
            <QueueSection title="Medium" calls={groupedCalls.medium} color="bg-yellow-500" />
            <QueueSection title="Low" calls={groupedCalls.low} color="bg-emerald-500" />
          </div>
        </div>

        {/* Right Col: Active Feed */}
        <div className="xl:col-span-2 space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-500 animate-pulse shadow-[0_0_10px_rgba(59,130,246,0.6)]"></span>
              Live Feed
            </h2>
            <div className="text-sm font-medium text-slate-400 bg-slate-900 py-1 px-3 rounded-full border border-slate-800">
              Showing {activeCalls.length} active sessions
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeCalls.length === 0 ? (
              <div className="col-span-2 py-20 text-center border border-dashed border-slate-800 rounded-2xl bg-slate-900/30">
                <p className="text-slate-500 font-medium">No active calls detected.</p>
                <p className="text-sm text-slate-600 mt-1">Waiting for incoming audio streams...</p>
              </div>
            ) : (
              activeCalls.map(call => (
                <CallCard key={call.id} call={call} />
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// -------------------------------------------------------------
// Helper Components
// -------------------------------------------------------------

function StatCard({ title, value, icon, trend, color = 'slate' }) {
  const colorClasses = {
    red: 'text-red-400 bg-red-400/10 border-red-400/20',
    blue: 'text-blue-400 bg-blue-400/10 border-blue-400/20',
    slate: 'text-slate-400 bg-slate-800 border-slate-700'
  };

  return (
    <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 backdrop-blur-md relative overflow-hidden group hover:border-slate-700 transition-colors">
      <div className="flex justify-between items-start">
        <div>
          <p className="text-sm font-medium text-slate-400 mb-1">{title}</p>
          <h3 className="text-3xl font-bold text-white">{value}</h3>
        </div>
        <div className={`p-2 rounded-xl border ${colorClasses[color]}`}>
          {icon}
        </div>
      </div>
      {trend && (
        <div className="mt-4 text-xs font-medium text-emerald-400 bg-emerald-400/10 inline-block px-2 py-1 rounded-md">
          {trend} vs last hour
        </div>
      )}
    </div>
  );
}

function QueueSection({ title, calls, color }) {
  return (
    <div className="border-b border-slate-800 last:border-0">
      <div className="bg-slate-800/40 px-4 py-3 flex justify-between items-center cursor-pointer hover:bg-slate-800/60 transition-colors">
        <div className="flex items-center gap-3">
          <div className={`w-3 h-3 rounded-full ${color}`}></div>
          <span className="font-semibold text-slate-200">{title} Priority</span>
        </div>
        <span className="bg-slate-900 text-slate-300 text-xs font-bold px-2.5 py-1 rounded-full border border-slate-700">
          {calls.length}
        </span>
      </div>
      <div className="p-2 space-y-1">
        {calls.length === 0 ? (
          <div className="text-xs text-slate-500 text-center py-4 font-medium">Empty queue</div>
        ) : (
          calls.slice(0, 5).map(call => <QueueItem key={call.id} call={call} />)
        )}
        {calls.length > 5 && (
          <div className="text-xs text-center text-slate-400 py-2 hover:text-white cursor-pointer transition-colors">
            +{calls.length - 5} more
          </div>
        )}
      </div>
    </div>
  );
}

function QueueItem({ call }) {
  const navigate = useNavigate();
  return (
    <div 
      onClick={() => navigate(`/call/${call.id}`)}
      className="flex items-center justify-between p-3 hover:bg-slate-800 rounded-lg cursor-pointer transition-colors group"
    >
      <div>
        <div className="text-sm font-mono text-slate-300 group-hover:text-white transition-colors">{call.id.substring(0,8)}</div>
        <div className="text-xs text-slate-500 capitalize">{call.currentEmotion}</div>
      </div>
      <div className="text-right">
        <div className="text-sm font-bold text-white">{call.currentSeverity.toFixed(1)}</div>
        <div className="text-[10px] uppercase tracking-wider text-slate-500">Severity</div>
      </div>
    </div>
  );
}

// React.memo to prevent re-renders unless the specific call object changes
const CallCard = React.memo(({ call }) => {
  const navigate = useNavigate();
  
  const emotionColors = {
    panic: 'text-red-400',
    abusive: 'text-orange-400',
    stress: 'text-yellow-400',
    drunk: 'text-purple-400',
    normal: 'text-emerald-400',
    unknown: 'text-slate-400'
  };

  const emotionColor = emotionColors[call.currentEmotion] || emotionColors.unknown;

  return (
    <div 
      onClick={() => navigate(`/call/${call.id}`)}
      className="bg-slate-900 border border-slate-800 rounded-2xl p-5 hover:border-blue-500/50 cursor-pointer transition-all duration-300 hover:shadow-[0_0_30px_rgba(59,130,246,0.1)] group relative overflow-hidden"
    >
      <div className="flex justify-between items-start mb-4">
        <div>
          <span className="text-xs font-mono bg-slate-800 text-slate-300 px-2 py-1 rounded-md mb-2 inline-block border border-slate-700">
            {call.id.split('-')[0]}...
          </span>
          <h3 className={`text-xl font-bold uppercase tracking-wide ${emotionColor}`}>
            {call.currentEmotion}
          </h3>
        </div>
        <div className="text-right">
          <div className="text-2xl font-black text-white">{call.currentSeverity.toFixed(1)}</div>
          <div className="text-[10px] text-slate-500 uppercase tracking-widest font-bold">Severity</div>
        </div>
      </div>

      {/* Mini severity bar */}
      <div className="h-2 w-full bg-slate-800 rounded-full overflow-hidden">
        <div 
          className="h-full transition-all duration-500 ease-out rounded-full"
          style={{ 
            width: `${(call.currentSeverity / 10) * 100}%`,
            backgroundColor: call.currentSeverity >= 7 ? '#ef4444' : call.currentSeverity >= 5 ? '#f97316' : call.currentSeverity >= 3 ? '#eab308' : '#10b981'
          }}
        />
      </div>
      
      {/* Sparkline placeholder for motion */}
      <div className="mt-4 flex gap-1 h-8 items-end opacity-50">
        {call.emotionHistory.slice(-15).map((h, i) => (
          <div 
            key={i} 
            className="flex-1 bg-slate-700 rounded-t-sm transition-all duration-300" 
            style={{ height: `${Math.max(10, (h.severity / 10) * 100)}%` }}
          />
        ))}
      </div>
    </div>
  );
});
