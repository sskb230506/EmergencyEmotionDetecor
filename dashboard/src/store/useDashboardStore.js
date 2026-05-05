import { create } from 'zustand';

// Calculate priority based on severity score
const calculatePriority = (severity) => {
  if (severity >= 7) return 'critical';
  if (severity >= 5) return 'high';
  if (severity >= 3) return 'medium';
  return 'low';
};

const useDashboardStore = create((set, get) => ({
  calls: new Map(),
  metrics: {
    activeCalls: 0,
    avgLatency: 0,
    queueSizes: { critical: 0, high: 0, medium: 0, low: 0 }
  },
  wsStatus: 'disconnected',
  socket: null,

  connectWS: () => {
    if (get().socket) return;
    
    // In dev, Vite proxies /ws to the gateway
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      set({ wsStatus: 'connected', socket: ws });
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        
        if (msg.type === 'session_init') {
          // New call initialized
          set((state) => {
            const newCalls = new Map(state.calls);
            newCalls.set(msg.callId, {
              id: msg.callId,
              status: 'analyzing',
              startTime: msg.timestamp,
              emotionHistory: [],
              currentEmotion: 'unknown',
              currentSeverity: 0,
              priority: 'low'
            });
            return { calls: newCalls };
          });
        } 
        else if (msg.type === 'classification') {
          // Update existing call
          set((state) => {
            const newCalls = new Map(state.calls);
            const call = newCalls.get(msg.callId) || {
              id: msg.callId,
              status: 'analyzing',
              startTime: msg.timestamp,
              emotionHistory: [],
            };

            const newHistory = [...call.emotionHistory, {
              emotion: msg.emotion,
              confidence: msg.confidence,
              severity: msg.severity,
              timestamp: msg.timestamp
            }];
            
            // Keep only last 20 entries for memory
            if (newHistory.length > 20) newHistory.shift();

            const priority = calculatePriority(msg.severity);

            newCalls.set(msg.callId, {
              ...call,
              currentEmotion: msg.emotion,
              currentSeverity: msg.severity,
              currentConfidence: msg.confidence,
              priority: priority,
              emotionHistory: newHistory
            });

            // Update metrics
            const queues = { critical: 0, high: 0, medium: 0, low: 0 };
            newCalls.forEach(c => {
              if (queues[c.priority] !== undefined) {
                queues[c.priority]++;
              }
            });

            return { 
              calls: newCalls,
              metrics: {
                ...state.metrics,
                activeCalls: newCalls.size,
                queueSizes: queues
              }
            };
          });
        }
      } catch (err) {
        console.error('Failed to parse WS message', err);
      }
    };

    ws.onclose = () => {
      set({ wsStatus: 'disconnected', socket: null });
      // Reconnect after 3s
      setTimeout(() => get().connectWS(), 3000);
    };

    ws.onerror = () => {
      set({ wsStatus: 'error' });
    };
  },

  disconnectWS: () => {
    const { socket } = get();
    if (socket) {
      socket.close();
      set({ socket: null, wsStatus: 'disconnected' });
    }
  },

  // For testing without backend
  mockDataStream: () => {
    setInterval(() => {
      const mockId = `mock-${Math.floor(Math.random() * 5)}`;
      const severities = [1, 2, 4, 6, 8, 9];
      const emotions = ['normal', 'stress', 'drunk', 'abusive', 'panic'];
      
      const rIdx = Math.floor(Math.random() * emotions.length);
      const sev = severities[rIdx];
      
      const mockMsg = {
        data: JSON.stringify({
          type: 'classification',
          callId: mockId,
          emotion: emotions[rIdx],
          confidence: 0.8 + (Math.random() * 0.2),
          severity: sev + (Math.random()),
          timestamp: Date.now()
        })
      };
      
      if (get().wsStatus === 'disconnected') {
        set({ wsStatus: 'connected' }); // Mock connection
      }
      
      // Simulate onmessage
      const evt = new MessageEvent('message', mockMsg);
      if (get().socket) get().socket.onmessage(evt);
      else {
        // If no socket, manually trigger update for testing
        // Duplicate logic from onmessage just for mock if no backend
      }
    }, 1500);
  }
}));

export default useDashboardStore;
