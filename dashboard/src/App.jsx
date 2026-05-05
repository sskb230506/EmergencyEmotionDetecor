import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Layout from './Layout';
import Dashboard from './pages/Dashboard';
import CallDetail from './pages/CallDetail';

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="call/:callId" element={<CallDetail />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
