import { useEffect, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { PwaInstallBanner } from './components/PwaInstallBanner'
import { AppShellPage } from './pages/AppShellPage'
import { LoginPage } from './pages/LoginPage'
import { ConfigPage } from './pages/pos/ConfigPage'
import { MonitorPage } from './pages/pos/MonitorPage'
import { PosPage } from './pages/pos/PosPage'
import { TerminalPage } from './pages/pos/TerminalPage'
import { VentasPage } from './pages/pos/VentasPage'
import { GastosPage } from './pages/pos/GastosPage'
import { NominaPage } from './pages/pos/NominaPage'
import { PlanPage } from './pages/pos/PlanPage'
import { SucursalesPage } from './pages/pos/SucursalesPage'
import { CartaPage } from './pages/carta/CartaPage'
import { CartaQrPage } from './pages/pos/CartaQrPage'
import { CartaFotosPage } from './pages/pos/CartaFotosPage'
import { DemoPage } from './pages/DemoPage'
import { HqPage } from './pages/HqPage'
import { StatusBars } from './components/StatusBars'
import { PlanPageLock } from './pages/pos/PlanLock'
import { FacturaPage } from './pages/FacturaPage'
import { RegisterPage } from './pages/RegisterPage'
import { ProtectedRoute } from './router/ProtectedRoute'

function App() {
  const [bannerVisible, setBannerVisible] = useState(false)

  useEffect(() => {
    document.body.classList.toggle('q-pwa-banner-visible', bannerVisible)
    return () => document.body.classList.remove('q-pwa-banner-visible')
  }, [bannerVisible])
  return (
    <>
      <StatusBars />
      <Routes>
        {/* Por ahora Quadre abre directo en el punto de venta; el resto sigue en /app. */}
        <Route path="/" element={<Navigate to="/pos" replace />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/registro" element={<RegisterPage />} />
        <Route
          path="/app/*"
          element={
            <ProtectedRoute>
              <AppShellPage />
            </ProtectedRoute>
          }
        />
        <Route path="/m/:code" element={<TerminalPage />} />
        <Route path="/factura/:orderId" element={<FacturaPage />} />
        <Route path="/carta/:slug" element={<CartaPage />} />
        <Route path="/demo" element={<DemoPage />} />
        <Route
          path="/hq"
          element={
            <ProtectedRoute>
              <HqPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/carta-fotos"
          element={
            <ProtectedRoute>
              <CartaFotosPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/carta-qr"
          element={
            <ProtectedRoute>
              <CartaQrPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/gastos"
          element={
            <ProtectedRoute>
              <GastosPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/nomina"
          element={
            <ProtectedRoute>
              <PlanPageLock feature="nomina" name="La nómina" section="nomina">
                <NominaPage />
              </PlanPageLock>
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/ventas"
          element={
            <ProtectedRoute>
              <VentasPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/sucursales"
          element={
            <ProtectedRoute>
              <SucursalesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/menu"
          element={
            <ProtectedRoute>
              <ConfigPage key="menu" section="menu" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/clientes"
          element={
            <ProtectedRoute>
              <ConfigPage key="clientes" section="clientes" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/config"
          element={
            <ProtectedRoute>
              <ConfigPage key="config" section="config" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/plan"
          element={
            <ProtectedRoute>
              <PlanPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/monitor"
          element={
            <ProtectedRoute>
              <MonitorPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos"
          element={
            <ProtectedRoute>
              <PosPage />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<Navigate to="/pos" replace />} />
      </Routes>
      <PwaInstallBanner onVisibilityChange={setBannerVisible} />
    </>
  )
}

export default App