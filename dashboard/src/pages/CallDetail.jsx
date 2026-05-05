import React, { useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Phone, AlertTriangle, ShieldAlert, HeartPulse } from 'lucide-react';
import useDashboardStore from '../store/useDashboardStore';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';

export default function CallDetail() {
  const { callId } = useParams();
  const navigate = useNavigate();
  const calls = useDashboardStore(state => state.calls);
  const call = calls.get(callId);

  // If call not found, show error state
  if (!call) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-slate-400">
        <p className="text-lg">Call Session Ended or Not Found</p>
        <button onClick={() => navigate('/')} className="mt-4 text-blue-400 hover:text-blue-300 underline">
          Return to Dashboard
        </button>
      </div>
    );
  }

  // Memoize chart data to prevent unnecessary re-renders
  const chartData = useMemo(() => {
    return call.emotionHistory.map((h, index) => ({
      time: index,
      severity: h.severity,
      confidence: h.confidence * 100
    }));
  }, [call.emotionHistory]);

  const severityColor = call.currentSeverity >= 7 ? 'text-red-500' : call.currentSeverity >= 5 ? 'text-orange-500' : call.currentSeverity >= 3 ? 'text-yellow-500' : 'text-emerald-500';
  const severityBg = call.currentSeverity >= 7 ? 'bg-red-500' : call.currentSeverity >= 5 ? 'bg-orange-500' : call.currentSeverity >= 3 ? 'bg-yellow-500' : 'bg-emerald-500';

  return (
    <div className="space-y-6 pb-12 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-4 mb-8">
        <button 
          onClick={() => navigate('/')}
          className="p-2 bg-slate-900 border border-slate-800 rounded-lg hover:bg-slate-800 transition-colors text-slate-400 hover:text-white"
        >
          <ArrowLeft size={20} />
        </button>
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-3">
            <Phone className="text-slate-400" size={24} />
            Session Analytics
            <span className="bg-slate-800 text-sm font-mono px-3 py-1 rounded-md text-slate-300 border border-slate-700">
              {callId}
            </span>
          </h1>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Left Col: Main Status */}
        <div className="lg:col-span-1 space-y-6">
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 backdrop-blur-md text-center relative overflow-hidden">
            {/* Status Glow */}
            <div className={`absolute top-0 left-1/2 -translate-x-1/2 w-32 h-32 ${severityBg} opacity-20 blur-[50px] rounded-full pointer-events-none`} />
            
            <p className="text-sm font-medium text-slate-400 mb-2 uppercase tracking-widest">Current Status</p>
            <h2 className={`text-5xl font-black uppercase tracking-tight mb-6 ${severityColor}`}>
              {call.currentEmotion}
            </h2>

            <div className="bg-slate-950 rounded-xl p-4 border border-slate-800 flex justify-between items-center mb-6">
              <span className="text-slate-400 font-medium">Severity Score</span>
              <span className={`text-3xl font-bold ${severityColor}`}>{call.currentSeverity.toFixed(1)}</span>
            </div>

            <div className="space-y-3 text-left">
              <InfoRow label="Confidence" value={`${(call.currentConfidence * 100).toFixed(1)}%`} />
              <InfoRow label="Chunks Analyzed" value={call.emotionHistory.length} />
              <InfoRow label="Started At" value={new Date(call.startTime).toLocaleTimeString()} />
            </div>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 backdrop-blur-md">
            <h3 className="font-bold text-white mb-4">Routing Recommendation</h3>
            <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-4 flex gap-4 items-start">
              <ShieldAlert className="text-blue-400 shrink-0 mt-1" />
              <div>
                <p className="text-white font-medium">Emergency Dispatch</p>
                <p className="text-sm text-slate-400 mt-1">Severity exceeded threshold. Auto-escalation triggered.</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Col: Visualizations */}
        <div className="lg:col-span-2 space-y-6">
          
          {/* Waveform Card */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 backdrop-blur-md">
            <div className="flex items-center justify-between mb-6">
              <h3 className="font-bold text-white flex items-center gap-2">
                <HeartPulse size={18} className="text-slate-400" />
                Live Audio Analysis
              </h3>
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-400 bg-emerald-400/10 px-3 py-1 rounded-full uppercase tracking-wider">
                <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse"></span>
                Receiving
              </div>
            </div>
            
            {/* HTML5 Canvas for high-performance waveform drawing */}
            <div className="bg-slate-950 rounded-xl border border-slate-800 p-4 h-48 overflow-hidden relative">
              <WaveformVisualizer active={true} />
              <div className="absolute inset-y-0 left-1/2 w-px bg-blue-500/30"></div>
            </div>
          </div>

          {/* Timeseries Chart */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 backdrop-blur-md">
            <h3 className="font-bold text-white mb-6">Severity & Confidence History</h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 5, right: 0, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorSeverity" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#ef4444" stopOpacity={0.3}/>
                      <stop offset="95%" stopColor="#ef4444" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis dataKey="time" stroke="#475569" tick={{fill: '#475569'}} tickFormatter={(val) => `t+${val*2}s`} />
                  <YAxis stroke="#475569" tick={{fill: '#475569'}} />
                  <Tooltip 
                    contentStyle={{ backgroundColor: '#0f172a', borderColor: '#1e293b', borderRadius: '8px' }}
                    itemStyle={{ color: '#f1f5f9' }}
                  />
                  <Area type="monotone" dataKey="severity" stroke="#ef4444" strokeWidth={3} fillOpacity={1} fill="url(#colorSeverity)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
          
        </div>
      </div>
    </div>
  );
}

function InfoRow({ label, value }) {
  return (
    <div className="flex justify-between items-center py-2 border-b border-slate-800/50 last:border-0">
      <span className="text-slate-400">{label}</span>
      <span className="text-white font-medium">{value}</span>
    </div>
  );
}

// -----------------------------------------------------------------
// High-Performance Canvas Waveform
// -----------------------------------------------------------------
const WaveformVisualizer = React.memo(({ active }) => {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    let animationFrameId;
    let phase = 0;

    const render = () => {
      // Resize handling
      if (canvas.width !== canvas.offsetWidth || canvas.height !== canvas.offsetHeight) {
        canvas.width = canvas.offsetWidth;
        canvas.height = canvas.offsetHeight;
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      
      const cy = canvas.height / 2;
      const amplitude = canvas.height * 0.3;
      
      // Draw grid
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.lineTo(canvas.width, cy);
      ctx.stroke();

      // Simulated real-time waveform 
      ctx.beginPath();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#3b82f6'; // blue-500
      
      for (let i = 0; i < canvas.width; i++) {
        // Create a chaotic but continuous looking wave using sine combinations
        const noise = Math.sin(i * 0.05 + phase) * Math.sin(i * 0.01 + phase * 0.5);
        const y = cy + noise * amplitude * (Math.random() * 0.2 + 0.8);
        
        if (i === 0) ctx.moveTo(i, y);
        else ctx.lineTo(i, y);
      }
      ctx.stroke();

      // Glow effect overlay
      ctx.shadowBlur = 15;
      ctx.shadowColor = '#3b82f6';
      ctx.stroke();
      ctx.shadowBlur = 0;

      phase -= 0.15;
      animationFrameId = requestAnimationFrame(render);
    };

    render();

    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, [active]);

  return <canvas ref={canvasRef} className="w-full h-full" />;
});
