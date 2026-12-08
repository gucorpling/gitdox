import React from 'react';
import { createRoot } from 'react-dom/client';
import WidgetDemoHarness from './DemoHarness.jsx';
import './index.css'

const container = document.getElementById('demo-root');
const root = createRoot(container);

root.render(
  <React.StrictMode>
    <WidgetDemoHarness />
  </React.StrictMode>
);