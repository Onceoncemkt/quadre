import { Link } from 'react-router-dom'

export type PosSection = 'ventas' | 'gastos' | 'nomina' | 'menu' | 'clientes' | 'config'

const sections: Array<{ id: PosSection; label: string; to: string }> = [
  { id: 'ventas', label: 'Ventas', to: '/pos/ventas' },
  { id: 'gastos', label: 'Gastos', to: '/pos/gastos' },
  { id: 'nomina', label: 'Nómina', to: '/pos/nomina' },
  { id: 'menu', label: 'Menú', to: '/pos/menu' },
  { id: 'clientes', label: 'Clientes', to: '/pos/clientes' },
  { id: 'config', label: 'Configuración', to: '/pos/config' },
]

// Menú principal de las pantallas de administración. Va ordenado por uso:
// primero lo de todos los días, al final lo que se arma una sola vez.
export function PosNav({ current }: { current: PosSection }) {
  return (
    <nav className="pos-nav" aria-label="Secciones del punto de venta">
      <Link to="/pos" className="pos-nav-item">Sala</Link>
      <Link to="/pos/monitor" className="pos-nav-item">Cocina</Link>
      {sections.map((section) =>
        section.id === current ? (
          <span key={section.id} className="pos-nav-item is-current" aria-current="page">{section.label}</span>
        ) : (
          <Link key={section.id} to={section.to} className="pos-nav-item">{section.label}</Link>
        ),
      )}
    </nav>
  )
}
