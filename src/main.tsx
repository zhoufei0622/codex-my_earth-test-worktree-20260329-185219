import { createRoot } from 'react-dom/client'
import '@cesium/engine/Source/Widget/CesiumWidget.css'
import '@cesium/widgets/Source/Viewer/Viewer.css'
import './index.css'
import App from './App'

createRoot(document.getElementById('root')!).render(<App />)

