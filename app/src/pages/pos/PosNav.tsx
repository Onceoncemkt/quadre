import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../state/auth'
import { setPosStaff } from '../../lib/posStaff'
import { usePosCanSetup } from '../../lib/posLocation'

export type PosSection = 'ventas' | 'gastos' | 'nomina' | 'menu' | 'clientes' | 'config' | 'plan' | 'sucursales'

const sections: Array<{ id: PosSection; label: string; to: string }> = [
  { id: 'ventas', label: 'Ventas', to: '/pos/ventas' },
  { id: 'gastos', label: 'Gastos', to: '/pos/gastos' },
  { id: 'nomina', label: 'Nómina', to: '/pos/nomina' },
  { id: 'menu', label: 'Menú', to: '/pos/menu' },
  { id: 'clientes', label: 'Clientes', to: '/pos/clientes' },
  { id: 'config', label: 'Configuración', to: '/pos/config' },
  { id: 'plan', label: 'Plan', to: '/pos/plan' },
  { id: 'sucursales', label: 'Sucursales', to: '/pos/sucursales' },
]

// Menú principal de las pantallas de administración. Va ordenado por uso:
// primero lo de todos los días, al final lo que se arma una sola vez.
export function PosNav({ current }: { current: PosSection }) {
  // El plan solo lo ve quien puede configurar. En Menú, la gerencia solo agrega productos si se lo permitieron.
  const canSetup = usePosCanSetup()
  // Sucursales solo aparece a quien es dueño de más de una.
  const { memberships } = useAuth()
  const manyBranches = memberships.filter((item) => item.role === 'OWNER').length > 1
  const visible = sections.filter((section) => (section.id === 'sucursales' ? manyBranches : canSetup || section.id !== 'plan'))
  return (
    <nav className="pos-nav" aria-label="Secciones del punto de venta">
      <Link to="/pos" className="pos-nav-item">Sala</Link>
      <Link to="/pos/monitor" className="pos-nav-item">Monitor</Link>
      {visible.map((section) =>
        section.id === current ? (
          <span key={section.id} className="pos-nav-item is-current" aria-current="page">{section.label}</span>
        ) : (
          <Link key={section.id} to={section.to} className="pos-nav-item">{section.label}</Link>
        ),
      )}
      <SignOut />
    </nav>
  )
}

// Salir de la cuenta en este dispositivo, para entrar con otra. Pide confirmar: en una
// tablet compartida, cerrar por error deja a todos fuera hasta que alguien vuelva a entrar.
export function SignOut() {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)

  if (!asking) {
    return <button type="button" className="pos-nav-item pos-nav-out" onClick={() => setAsking(true)}>Cerrar sesión</button>
  }
  return (
    <span className="pos-nav-ask">
      ¿Cerrar sesión?
      <button
        type="button"
        className="pos-nav-item is-current"
        onClick={() => {
          setPosStaff(null)
          logout()
          navigate('/login', { replace: true })
        }}
      >
        Sí, salir
      </button>
      <button type="button" className="pos-nav-item" onClick={() => setAsking(false)}>No</button>
    </span>
  )
}
