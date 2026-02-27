import ReactDOM from 'react-dom/client'
import { App } from './ui/App'
import './ui/styles.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  // StrictMode temporarily disabled for WebGPU debugging (double-invocation causes context issues)
  <App />
)
