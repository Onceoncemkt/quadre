import { useState } from 'react'

// ============================================================
// QUADRE — Landing del punto de venta
// Identidad: Tinta #22333D · Cuadró #C1FF72 · Papel #F7F7F2
// Tipos: Archivo (títulos y texto) + Spline Sans Mono (dinero)
// La pieza central es una mesa que se puede operar: comandar, enviar y cobrar.
// ============================================================

const APP = 'https://app.quadre.mx'
const signup = (plan?: string) => `${APP}/registro${plan ? `?plan=${plan}` : ''}`

const css = `
@import url('https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&family=Spline+Sans+Mono:wght@400;500;700&display=swap');

.q-root{
  --tinta:#22333D;--tinta2:#2C4150;--cuadro:#C1FF72;--papel:#F7F7F2;--blanco:#fff;
  --gris:#55656E;--linea:#DCDED4;--lineaD:#40545F;--aviso:#F2B84B;
  background:var(--papel);color:var(--tinta);
  font-family:'Archivo',system-ui,sans-serif;font-size:17px;line-height:1.55;
  -webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;text-size-adjust:100%;overflow-x:hidden;
}
.q-root *{margin:0;padding:0;box-sizing:border-box;}
.q-root a{color:inherit;}
.q-root :focus-visible{outline:3px solid var(--tinta);outline-offset:3px;border-radius:6px;}
.q-mono{font-family:'Spline Sans Mono',ui-monospace,monospace;font-variant-numeric:tabular-nums;}
.q-wrap{max-width:1168px;margin:0 auto;padding:0 max(clamp(18px,4vw,32px),env(safe-area-inset-left)) 0 max(clamp(18px,4vw,32px),env(safe-area-inset-right));}
.q-root h1,.q-root h2,.q-root h3{text-wrap:balance;overflow-wrap:break-word;}
.q-display{font-variation-settings:'wdth' 118;font-weight:900;letter-spacing:-.025em;line-height:1.04;}

/* ---------- navegación ---------- */
.q-nav{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 0;}
.q-logo{display:flex;align-items:center;gap:10px;text-decoration:none;min-height:44px;}
.q-logo svg{width:34px;height:34px;}
.q-logo span{font-variation-settings:'wdth' 118;font-weight:900;font-size:24px;letter-spacing:-.02em;}
.q-links{display:flex;align-items:center;gap:clamp(4px,1.6vw,18px);font-weight:600;font-size:15px;}
.q-links a{text-decoration:none;white-space:nowrap;}
.q-links a:not(.q-btn){display:inline-flex;align-items:center;min-height:44px;padding:0 6px;}
.q-links a:hover{text-decoration:underline;text-underline-offset:4px;}
@media(max-width:760px){.q-links a.q-hide:not(.q-btn){display:none;}}
.q-btn{
  display:inline-flex;align-items:center;justify-content:center;background:var(--tinta);color:#fff !important;
  border:2px solid var(--tinta);cursor:pointer;font-family:inherit;font-weight:700;font-size:15px;
  padding:11px 20px;border-radius:10px;text-decoration:none;min-height:44px;text-align:center;
}
@media(max-width:380px){.q-links .q-btn{padding:11px 14px;}.q-logo span{font-size:21px;}}
.q-btn:hover{background:var(--tinta2);}
.q-btn.big{font-size:18px;padding:16px 28px;}
.q-btn.lime{background:var(--cuadro);border-color:var(--cuadro);color:var(--tinta) !important;}
.q-btn.lime:hover{filter:brightness(.95);}
.q-btn.line{background:transparent;color:var(--tinta) !important;}
.q-btn.line:hover{background:rgba(34,51,61,.07);}

/* ---------- inicio ---------- */
.q-hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);gap:clamp(32px,4.5vw,52px);align-items:center;padding-top:44px;padding-bottom:80px;}
.q-hero>*{min-width:0;}
@media(max-width:960px){.q-hero{grid-template-columns:minmax(0,1fr);gap:36px;padding-top:20px;padding-bottom:56px;}}
.q-h1{font-size:clamp(36px,3.6vw + 22px,64px);}
.q-h1 mark{background:var(--cuadro);color:var(--tinta);padding:0 .12em;border-radius:.08em;-webkit-box-decoration-break:clone;box-decoration-break:clone;}
.q-lead{font-size:clamp(17px,1vw + 13px,19px);color:var(--gris);margin:22px 0 30px;max-width:560px;}
.q-cta{display:flex;flex-wrap:wrap;gap:12px;align-items:center;}
@media(max-width:480px){.q-cta .q-btn{flex:1 1 100%;}}
.q-note{font-size:14.5px;color:var(--gris);margin-top:16px;}

/* ---------- la mesa que se opera ---------- */
.q-demo{background:var(--tinta);color:var(--papel);border-radius:18px;padding:clamp(12px,3vw,18px);width:100%;max-width:680px;justify-self:center;box-shadow:0 30px 70px rgba(34,51,61,.28);}
.q-demo-top{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;font-size:14px;color:#B3C0C7;padding:2px 4px 14px;}
.q-demo-top strong{color:#fff;font-size:15px;}
.q-demo-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;}
@media(max-width:520px){.q-demo-grid{grid-template-columns:minmax(0,1fr);}.q-menu{grid-template-columns:repeat(2,minmax(0,1fr));}.q-menu button{flex-direction:column;align-items:flex-start;gap:2px;}.q-bill{min-height:230px;}}
.q-menu{display:grid;gap:8px;align-content:start;}
.q-menu button{
  display:flex;justify-content:space-between;gap:10px;align-items:center;width:100%;
  background:var(--tinta2);color:#fff;border:1px solid var(--lineaD);border-radius:10px;
  padding:12px 14px;min-height:46px;font-family:inherit;font-size:15px;font-weight:600;cursor:pointer;text-align:left;
}
.q-menu button:hover:not(:disabled){border-color:var(--cuadro);}
.q-menu button:disabled{opacity:.45;cursor:default;}
.q-menu small{font-size:13px;color:#B3C0C7;}
.q-bill{background:var(--papel);color:var(--tinta);border-radius:10px;padding:16px 16px 14px;display:flex;flex-direction:column;min-height:286px;}
.q-bill h3{font-size:17px;font-weight:800;display:flex;justify-content:space-between;align-items:baseline;}
.q-bill h3 small{font-size:12.5px;font-weight:500;color:var(--gris);}
.q-bill ul{list-style:none;margin:10px 0;flex:1;}
.q-bill li{display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px dotted var(--linea);font-size:14.5px;}
.q-bill .vacio{color:var(--gris);font-size:14.5px;padding:18px 0;flex:1;}
.q-chip{display:inline-block;font-size:11.5px;font-weight:700;padding:1px 8px;border-radius:99px;margin-left:8px;vertical-align:middle;}
.q-chip.cocina{background:var(--aviso);}
.q-chip.listo{background:var(--cuadro);}
.q-total{display:flex;justify-content:space-between;align-items:baseline;border-top:2px dashed var(--tinta);padding-top:10px;font-weight:800;}
.q-total .q-mono{font-size:24px;}
.q-step{
  margin-top:12px;width:100%;border:none;border-radius:10px;padding:13px;font-family:inherit;font-size:16px;font-weight:800;cursor:pointer;
  background:var(--tinta);color:#fff;
}
.q-step.go{background:var(--cuadro);color:var(--tinta);}
.q-step:disabled{opacity:.4;cursor:default;}
.q-demo-foot{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;padding:14px 4px 2px;font-size:14px;color:#B3C0C7;}
.q-demo-foot strong{color:var(--cuadro);font-size:17px;}

/* ---------- secciones ---------- */
.q-sec{padding:clamp(52px,8vw,76px) 0;}
.q-sec.dark{background:var(--tinta);color:var(--papel);}
.q-h2{font-size:clamp(28px,2.6vw + 18px,44px);max-width:760px;}
.q-sub{font-size:clamp(16.5px,.6vw + 14px,18px);color:var(--gris);margin-top:14px;max-width:640px;}
.q-sec.dark .q-sub{color:#B9C5CB;}

/* un turno, paso por paso */
.q-turno{list-style:none;counter-reset:t;margin-top:40px;display:grid;grid-template-columns:repeat(5,1fr);gap:0;}
.q-turno li{counter-increment:t;border-top:3px solid var(--cuadro);padding:18px 20px 0 0;}
@media(max-width:900px){.q-turno{grid-template-columns:repeat(3,minmax(0,1fr));row-gap:30px;}}
@media(max-width:620px){
  .q-turno{grid-template-columns:minmax(0,1fr);row-gap:0;margin-top:30px;}
  .q-turno li{display:grid;grid-template-columns:44px minmax(0,1fr);column-gap:8px;padding:16px 0 18px;}
  .q-turno li::before{grid-row:1 / span 2;margin:0;}
  .q-turno li>*{grid-column:2;}
}
.q-turno li::before{content:counter(t);display:block;font-variation-settings:'wdth' 118;font-weight:900;font-size:38px;line-height:1;color:var(--cuadro);margin-bottom:10px;}
.q-turno h3{font-size:18px;font-weight:800;margin-bottom:6px;}
.q-turno p{font-size:15.5px;color:#C9D3D8;}

/* quién usa qué */
.q-roles{margin-top:40px;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0 28px;}
@media(max-width:1040px){.q-roles{grid-template-columns:repeat(2,minmax(0,1fr));gap:36px 32px;}}
@media(max-width:560px){.q-roles{grid-template-columns:minmax(0,1fr);margin-top:30px;}}
.q-roles h3{font-size:21px;font-weight:800;padding-bottom:10px;border-bottom:3px solid var(--tinta);}
.q-roles ul{list-style:none;}
.q-roles li{padding:11px 0;border-bottom:1px solid var(--linea);font-size:15.5px;}
.q-roles li b{display:block;font-weight:700;}
.q-roles li span{color:var(--gris);}

/* incluido */
.q-incl{margin-top:36px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(12px,1.8vw,18px);}
@media(max-width:960px){.q-incl{grid-template-columns:repeat(2,minmax(0,1fr));}}
@media(max-width:560px){.q-incl{grid-template-columns:minmax(0,1fr);margin-top:28px;}}
.q-incl div{background:var(--blanco);border:1px solid var(--linea);border-radius:14px;padding:clamp(18px,2.4vw,24px);}
.q-incl .n{font-variation-settings:'wdth' 118;font-weight:900;font-size:clamp(21px,1vw + 15px,27px);line-height:1.05;letter-spacing:-.02em;}
.q-incl p{color:var(--gris);font-size:15.5px;margin-top:8px;}
.q-incl p.n{color:var(--tinta);margin-top:0;}

/* forma de pago y comparativa */
.q-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}
.q-ciclo{margin-top:28px;display:inline-flex;flex-wrap:wrap;gap:6px;padding:6px;border:1px solid var(--linea);border-radius:14px;background:var(--blanco);}
.q-ciclo button{min-height:44px;padding:0 18px;border:0;border-radius:9px;background:transparent;color:var(--tinta);font-family:inherit;font-size:15px;font-weight:700;cursor:pointer;}
.q-ciclo button.on{background:var(--tinta);color:#fff;}
.q-ciclo + .q-planes{margin-top:20px;}
@media(max-width:520px){.q-ciclo{display:flex;}.q-ciclo button{flex:1 1 100%;}}
.q-h3{font-size:clamp(24px,1.6vw + 17px,32px);margin-top:clamp(44px,6vw,64px);}
.q-cmp{margin-top:22px;background:var(--blanco);border:1px solid var(--linea);border-radius:16px;padding:6px clamp(14px,2.4vw,26px) 12px;}
.q-cmp-head,.q-cmp-row{display:grid;grid-template-columns:minmax(0,1fr) repeat(3,clamp(62px,13vw,128px));align-items:center;column-gap:6px;}
.q-cmp-head{position:sticky;top:0;background:var(--blanco);padding:14px 0 12px;border-bottom:3px solid var(--tinta);font-weight:800;font-size:clamp(13.5px,.5vw + 12px,16px);z-index:1;}
.q-cmp-head span + span,.q-cmp-row span + span{text-align:center;}
.q-cmp-group{font-weight:800;font-size:15px;color:var(--gris);padding:20px 0 6px;}
.q-cmp-row{padding:11px 0;border-top:1px solid var(--linea);font-size:clamp(14.5px,.4vw + 13px,15.5px);}
.q-cmp-si{display:inline-block;width:14px;height:14px;background:var(--cuadro);border:1.5px solid var(--tinta);}
.q-cmp-no{display:inline-block;width:14px;height:2px;background:var(--linea);vertical-align:middle;}
.q-cmp-text{font-size:clamp(12px,.4vw + 10.5px,14px);font-weight:700;line-height:1.2;display:inline-block;}

/* planes */
.q-planes{margin-top:40px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;align-items:stretch;}
@media(max-width:980px){.q-planes{grid-template-columns:minmax(0,1fr);gap:16px;margin-top:30px;}}
@media(min-width:641px) and (max-width:980px){
  .q-plan{display:grid !important;grid-template-columns:minmax(0,5fr) minmax(0,6fr);column-gap:32px;align-content:start;}
  .q-plan>*{grid-column:1;}
  .q-plan>ul{grid-column:2;grid-row:1 / span 6;margin:0 !important;align-self:start;}
  .q-plan>ul li:first-child{border-top:0;}
  .q-plan>.q-btn{margin-top:18px;align-self:end;}
}
.q-plan{background:var(--blanco);border:1px solid var(--linea);border-radius:16px;padding:clamp(22px,3vw,28px) clamp(20px,2.6vw,26px);display:flex;flex-direction:column;}
.q-plan.top{border:3px solid var(--tinta);background:var(--tinta);color:var(--papel);}
.q-plan h3{font-variation-settings:'wdth' 118;font-weight:900;font-size:30px;letter-spacing:-.02em;}
.q-plan .para{color:var(--gris);font-size:15.5px;margin-top:2px;}
.q-plan.top .para{color:#B9C5CB;}
.q-precio{margin:18px 0 4px;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;}
.q-precio .q-mono{font-size:clamp(38px,2vw + 26px,44px);font-weight:700;letter-spacing:-.03em;line-height:1;}
.q-precio span{font-size:15px;}
.q-antes{font-size:14.5px;color:var(--gris);}
.q-plan.top .q-antes{color:#B9C5CB;}
.q-antes s{text-decoration-thickness:2px;}
.q-plan ul{list-style:none;margin:18px 0 22px;flex:1;}
.q-plan li{padding:8px 0 8px 22px;position:relative;font-size:15.5px;border-top:1px solid var(--linea);}
.q-plan.top li{border-top-color:var(--lineaD);}
.q-plan li::before{content:'';position:absolute;left:0;top:16px;width:10px;height:10px;background:var(--cuadro);border:1px solid var(--tinta);}
.q-plan li b{display:block;font-weight:700;}
.q-plan li span{display:block;font-size:14.5px;line-height:1.4;color:var(--gris);margin-top:2px;}
.q-plan.top li span{color:#C9D3D8;}
.q-plan .q-btn{width:100%;}
.q-letra{margin-top:20px;font-size:14.5px;color:var(--gris);max-width:760px;}

/* origen */
.q-origen{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);gap:48px;align-items:center;}
@media(max-width:900px){.q-origen{grid-template-columns:minmax(0,1fr);gap:28px;}.q-lugares{grid-template-columns:repeat(2,minmax(0,1fr));}}
@media(max-width:560px){.q-lugares{grid-template-columns:minmax(0,1fr);}}
.q-origen p{font-size:clamp(16.5px,.6vw + 14px,18px);color:#C9D3D8;margin-top:16px;}
.q-lugares{display:grid;gap:14px;}
.q-lugares div{border:1px solid var(--lineaD);border-radius:14px;padding:20px 22px;}
.q-lugares b{font-variation-settings:'wdth' 118;font-weight:900;font-size:24px;display:block;}
.q-lugares span{color:#B9C5CB;font-size:15.5px;}

/* preguntas */
.q-faq{margin-top:32px;max-width:820px;}
.q-faq details{border-top:1px solid var(--linea);padding:18px 0;}
.q-faq details:last-child{border-bottom:1px solid var(--linea);}
.q-faq summary{cursor:pointer;font-weight:800;font-size:clamp(16.5px,.6vw + 14px,18px);list-style:none;display:flex;justify-content:space-between;gap:16px;}
.q-faq summary::-webkit-details-marker{display:none;}
.q-faq summary::after{content:'+';font-weight:500;font-size:24px;line-height:1;}
.q-faq details[open] summary::after{content:'–';}
.q-faq p{color:var(--gris);margin-top:10px;max-width:700px;}

/* cierre y pie */
.q-fin{background:var(--cuadro);padding:clamp(48px,7vw,68px) 0;}
@media(max-width:480px){.q-fin .q-btn{width:100%;}}
.q-fin .q-wrap{display:flex;justify-content:space-between;align-items:center;gap:28px;flex-wrap:wrap;}
.q-fin h2{font-size:clamp(28px,4vw,42px);max-width:640px;}
.q-pie{padding:30px 0 40px;font-size:14.5px;color:var(--gris);}
.q-pie .q-wrap{display:flex;justify-content:space-between;align-items:center;gap:8px 24px;flex-wrap:wrap;}
.q-pie nav{display:flex;flex-wrap:wrap;gap:0 22px;margin-left:-4px;}
.q-pie a{text-underline-offset:3px;display:inline-flex;align-items:center;min-height:44px;padding:0 4px;}
`

function Mark({ size = 34, ink = '#22333D', check = '#C1FF72' }: { size?: number; ink?: string; check?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="56" cy="52" r="38" stroke={ink} strokeWidth="13" />
      <path d="M62 74 L78 92 L112 44" stroke={check} strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const money = (value: number) => `$${value.toLocaleString('es-MX')}`

const menu = [
  { name: 'Alitas BBQ', price: 135 },
  { name: 'Hamburguesa clásica', price: 159 },
  { name: 'Cerveza de barril', price: 55 },
  { name: 'Limonada mineral', price: 45 },
]

type Stage = 'tomando' | 'cocina' | 'listo'

// Una mesa que se opera de verdad: comandar, enviar a cocina y cobrar, como en el punto de venta.
function TableDemo() {
  const [items, setItems] = useState<Array<{ name: string; price: number; qty: number }>>([{ name: 'Alitas BBQ', price: 135, qty: 1 }])
  const [stage, setStage] = useState<Stage>('tomando')
  const [table, setTable] = useState(4)
  const [sold, setSold] = useState(2380)
  const [closed, setClosed] = useState(7)
  const total = items.reduce((sum, item) => sum + item.price * item.qty, 0)

  function add(product: { name: string; price: number }) {
    setItems((current) => {
      const found = current.find((item) => item.name === product.name)
      return found ? current.map((item) => (item === found ? { ...item, qty: item.qty + 1 } : item)) : [...current, { ...product, qty: 1 }]
    })
  }

  function next() {
    if (stage === 'tomando') setStage('cocina')
    else if (stage === 'cocina') setStage('listo')
    else {
      setSold((value) => value + total)
      setClosed((value) => value + 1)
      setItems([])
      setTable((value) => (value >= 12 ? 1 : value + 1))
      setStage('tomando')
    }
  }

  const label = stage === 'tomando' ? 'Enviar a cocina' : stage === 'cocina' ? 'Cocina marca listo' : `Cobrar ${money(total)}`
  return (
    <div className="q-demo" aria-label="Demostración: opera una mesa">
      <div className="q-demo-top">
        <strong>Pruébalo: atiende la mesa {table}</strong>
        <span>Toca un platillo</span>
      </div>
      <div className="q-demo-grid">
        <div className="q-menu">
          {menu.map((product) => (
            <button key={product.name} type="button" disabled={stage !== 'tomando'} onClick={() => add(product)}>
              <span>{product.name}</span>
              <small className="q-mono">{money(product.price)}</small>
            </button>
          ))}
        </div>
        <div className="q-bill" aria-live="polite">
          <h3>
            Mesa {table}
            <small>{stage === 'tomando' ? 'Tomando la orden' : stage === 'cocina' ? 'En cocina' : 'Lista para cobrar'}</small>
          </h3>
          {items.length === 0 ? (
            <p className="vacio">Mesa libre. Agrega el primer platillo.</p>
          ) : (
            <ul>
              {items.map((item) => (
                <li key={item.name}>
                  <span>
                    {item.qty} {item.name}
                    {stage === 'cocina' && <span className="q-chip cocina">En cocina</span>}
                    {stage === 'listo' && <span className="q-chip listo">Listo</span>}
                  </span>
                  <span className="q-mono">{money(item.price * item.qty)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="q-total">
            <span>Total</span>
            <span className="q-mono">{money(total)}</span>
          </div>
          <button type="button" className={`q-step${stage === 'listo' ? ' go' : ''}`} disabled={items.length === 0} onClick={next}>
            {label}
          </button>
        </div>
      </div>
      <div className="q-demo-foot">
        <span>Turno de hoy: {closed} cuentas cobradas</span>
        <strong className="q-mono">{money(sold)}</strong>
      </div>
    </div>
  )
}

const plans = [
  {
    tier: 'BASICO',
    name: 'Comanda',
    para: 'Mostrador, cafetería y local pequeño',
    price: 249,
    list: 390,
    features: [{ name: 'Corte de caja guiado', text: 'Te dice cuánto efectivo debe haber y si la caja cuadró, turno por turno.' }, { name: 'Tu salón en pantalla', text: 'Ves qué mesa está libre, cuál sigue abierta y cuál ya pidió la cuenta.' }, { name: 'Meseros desde su celular', text: 'Toman la orden en la mesa con su PIN y llega sola a cocina y barra.' }, { name: 'Comandas por estación', text: 'Cada platillo se imprime donde se prepara: cocina, barra o parrilla.' }, { name: 'Cuentas por persona', text: 'Cada quien paga lo suyo, con abonos, pago mixto y propina.' }, { name: 'Para llevar y a domicilio', text: 'Los pedidos de mostrador y de reparto entran a la misma caja.' }, { name: 'Descuentos con autorización', text: 'Solo quien tú decides puede dar un descuento o una cortesía.' }, { name: 'Inventario que se descuenta solo', text: 'Cada venta baja tus insumos según la receta y te avisa cuando algo está por acabarse.' }, { name: 'Encuestas en el ticket', text: 'Tu cliente califica desde su celular y ves cómo atiende cada mesero.' }],
  },
  {
    tier: 'PRO',
    name: 'Salón',
    para: 'Restaurantes con meseros',
    price: 449,
    list: 690,
    top: true,
    features: [{ name: 'Todo lo de Comanda', text: 'Y además:' }, { name: 'Pantalla de cocina y barra', text: 'Los pedidos aparecen al momento y se marcan listos, sin gritos ni papelitos.' }, { name: 'Reservaciones y pedidos programados', text: 'Apartas la mesa y dejas listo el pedido de otro día.' }, { name: 'Carta en línea con pedidos', text: 'Tu menú en una página con tu nombre: tu cliente pide desde su celular y el pedido cae en tu caja.' }, { name: 'Costo y margen de cada platillo', text: 'Con la receta sabes cuánto te cuesta y cuánto te deja lo que vendes.' }, { name: 'Clientes y proveedores', text: 'Los datos de tus clientes a la mano y cada gasto ligado a su proveedor.' }, { name: 'Facturación electrónica', text: 'Tu cliente se factura solo con el QR de su ticket. 100 folios al mes.' }],
  },
  {
    tier: 'TOTAL',
    name: 'Dueño',
    para: 'Control completo del dinero',
    price: 699,
    list: 1090,
    features: [{ name: 'Todo lo de Salón', text: 'Y además:' }, { name: 'Sobres para renta, luz y nómina', text: 'Apartas un poco cada noche y llegas a fin de mes con el dinero listo.' }, { name: 'Saldo de tarjeta', text: 'Sabes cuánto de lo cobrado con tarjeta ya te depositaron y cuánto se fue en comisiones.' }, { name: 'Cuentas con socios', text: 'Lo que cada socio puso y retiró, claro y al día.' }, { name: 'Nómina con checador', text: 'Subes el archivo de tu reloj y salen horas, retardos y lo que toca pagar.' }, { name: 'Bitácora y alertas', text: 'Cada cancelación, descuento, cortesía y reimpresión, con quién la hizo y a qué hora.' }, { name: 'Histórico año contra año', text: 'Comparas cada mes con el mismo del año pasado y ves si vas creciendo.' }, { name: 'Facturación electrónica', text: 'Tu cliente se factura solo con el QR de su ticket. 300 folios al mes.' }],
  },
]

// Pago anual: se cobran 10 meses y se usan 12.
const YEAR_MONTHS = 10
// El precio de lanzamiento vale para quien contrate antes del 1 de marzo de 2027 (hora de México).
const launchOn = Date.now() < Date.parse('2027-03-01T06:00:00Z')
const shownPlans = plans.map((plan) => (launchOn ? plan : { ...plan, price: plan.list }))

const included = [
  ['Meseros en su celular', 'Cada mesero comanda con su PIN desde el equipo que ya tiene.'],
  ['Usuarios y dispositivos ilimitados', 'Todo tu equipo entra, en las tabletas y celulares que necesites.'],
  ['Mesas con mapa', 'Tu salón dibujado como es, con áreas, formas y lugares.'],
  ['Cuentas por comensal', 'Cada quien paga lo suyo, con abonos, pago mixto y propina.'],
  ['Encuestas en cada cuenta', 'Tu cliente califica desde el código del ticket y ves cómo atendió cada mesero.'],
  ['Para llevar y a domicilio', 'Los pedidos de mostrador y de reparto entran a la misma caja.'],
]

type Cell = boolean | string
const compare: Array<{ group: string; rows: Array<[string, Cell, Cell, Cell]> }> = [
  {
    group: 'Servicio',
    rows: [
      ['Mesas con mapa del salón', true, true, true],
      ['Meseros con PIN desde su celular', true, true, true],
      ['Cuentas separadas, abonos y propinas', true, true, true],
      ['Para llevar y a domicilio', true, true, true],
      ['Encuestas en cada cuenta', true, true, true],
      ['Pantalla de cocina y barra', 'Módulo, $99', true, true],
      ['Reservaciones y pedidos programados', false, true, true],
      ['Carta en línea con pedidos', 'Módulo, $99', true, true],
    ],
  },
  {
    group: 'Caja y control',
    rows: [
      ['Turnos y corte de caja', true, true, true],
      ['Descuentos y cortesías con autorización', true, true, true],
      ['Usuarios y dispositivos ilimitados', true, true, true],
      ['Varias sucursales: ventas juntas y copia de menú', true, true, true],
      ['Clientes y proveedores', false, true, true],
      ['Inventario con recetas, conteo y alertas de mínimo', true, true, true],
      ['Costo y margen de cada platillo', false, true, true],
      ['Facturación electrónica', 'Módulo, $99: 50 folios', '100 folios', '300 folios'],
    ],
  },
  {
    group: 'Dinero del negocio',
    rows: [
      ['Sobres y saldo de tarjeta', false, false, true],
      ['Cuentas con socios', false, false, true],
      ['Nómina con checador', false, false, true],
      ['Bitácora de cancelaciones, descuentos y reimpresiones', false, false, true],
      ['Histórico de ventas año contra año', false, false, true],
    ],
  },
]

function Mark3({ value }: { value: Cell }) {
  if (typeof value === 'string') return <span className="q-cmp-text">{value}</span>
  return value ? <span className="q-cmp-si"><span className="q-sr">Incluido</span></span> : <span className="q-cmp-no"><span className="q-sr">No incluido</span></span>
}

function Plans() {
  const [yearly, setYearly] = useState(false)
  return (
    <>
      <div className="q-ciclo" role="group" aria-label="Forma de pago">
        <button type="button" className={yearly ? '' : 'on'} aria-pressed={!yearly} onClick={() => setYearly(false)}>Pago mensual</button>
        <button type="button" className={yearly ? 'on' : ''} aria-pressed={yearly} onClick={() => setYearly(true)}>Pago anual, 2 meses gratis</button>
      </div>
      <div className="q-planes">
        {shownPlans.map((plan) => (
          <article key={plan.tier} className={`q-plan${plan.top ? ' top' : ''}`}>
            <h3>{plan.name}</h3>
            <p className="para">{plan.para}</p>
            <p className="q-precio">
              <span className="q-mono">{money(yearly ? plan.price * YEAR_MONTHS : plan.price)}</span>
              <span>{yearly ? 'al año + IVA' : 'al mes + IVA'}</span>
            </p>
            <p className="q-antes">{yearly ? `Pagas 10 meses y usas 12: ahorras ${money(plan.price * 2)}.` : plan.price < plan.list ? <>Precio regular: <s>{money(plan.list)}</s></> : 'Sin plazo forzoso.'}</p>
            <ul>
              {plan.features.map((item) => <li key={item.name}><b>{item.name}</b><span>{item.text}</span></li>)}
            </ul>
            <a className={`q-btn${plan.top ? ' lime' : ''}`} href={signup(plan.tier)}>Probar {plan.name} gratis</a>
          </article>
        ))}
      </div>
    </>
  )
}

export default function App() {
  return (
    <div className="q-root">
      <style>{css}</style>

      <header className="q-wrap">
        <nav className="q-nav" aria-label="Principal">
          <a className="q-logo" href="#inicio">
            <Mark />
            <span>quadre</span>
          </a>
          <div className="q-links">
            <a className="q-hide" href="#funciones">Funciones</a>
            <a className="q-hide" href="#planes">Planes</a>
            <a className="q-hide" href="#preguntas">Preguntas</a>
            <a href={`${APP}/login?cuenta=1`}>Entrar</a>
            <a className="q-btn" href={signup()}>Prueba gratis</a>
          </div>
        </nav>
      </header>

      <main id="inicio">
        <section className="q-wrap q-hero">
          <div>
            <h1 className="q-display q-h1">
              De la mesa al corte de caja, <mark>todo cuadra</mark>.
            </h1>
            <p className="q-lead">
              Quadre es el punto de venta para restaurantes, bares y cafeterías. Tus meseros comandan desde su celular, cocina lo recibe al instante y tú cierras el día sabiendo cuánto entró, por dónde y quién lo cobró.
            </p>
            <div className="q-cta">
              <a className="q-btn big" href={signup()}>Empieza gratis 14 días</a>
              <a className="q-btn big line" href={`${APP}/demo`}>Probar la demo</a>
            </div>
            <p className="q-note">La demo abre un restaurante de ejemplo sin registrarte. Sin tarjeta para empezar y con usuarios ilimitados en todos los planes.</p>
          </div>
          <TableDemo />
        </section>

        <section className="q-sec dark">
          <div className="q-wrap">
            <h2 className="q-display q-h2">Un turno completo, de principio a fin</h2>
            <p className="q-sub">Cada paso del servicio queda registrado con nombre y hora, para que el cierre sea contar y confirmar.</p>
            <ol className="q-turno">
              <li><h3>Abres el turno</h3><p>Con el fondo de caja contado y el nombre de quien abre.</p></li>
              <li><h3>Los meseros comandan</h3><p>Cada uno entra con su PIN desde su propio celular.</p></li>
              <li><h3>Cocina y barra reciben</h3><p>En monitor y en impresora, cada estación con lo suyo.</p></li>
              <li><h3>Cobras como venga</h3><p>Cuentas separadas, abonos, pago mixto y propina.</p></li>
              <li><h3>Cierras y cuadra</h3><p>Lo contado contra lo esperado, con cada gasto y retiro a la vista.</p></li>
            </ol>
          </div>
        </section>

        <section className="q-sec" id="funciones">
          <div className="q-wrap">
            <h2 className="q-display q-h2">Hecho para cada persona del restaurante</h2>
            <p className="q-sub">Cada quien ve lo que necesita para hacer bien su parte.</p>
            <div className="q-roles">
              <div>
                <h3>Meseros</h3>
                <ul>
                  <li><b>Comandan desde su celular</b><span>Con un enlace y su PIN, usando el equipo que ya tienen.</span></li>
                  <li><b>Repiten la ronda con un toque</b><span>La misma orden, lista para enviar.</span></li>
                  <li><b>Reciben el aviso de "listo"</b><span>Saben qué platillo ya salió y de qué mesa.</span></li>
                  <li><b>Ven sus ventas y propinas</b><span>Al momento, durante su turno.</span></li>
                </ul>
              </div>
              <div>
                <h3>Cocina y barra</h3>
                <ul>
                  <li><b>Monitor por estación</b><span>Cada área ve solo lo que prepara.</span></li>
                  <li><b>Tiempos a la vista</b><span>El ticket avisa cuando una orden se retrasa.</span></li>
                  <li><b>Entradas, fuertes y postres</b><span>Cada tiempo sale cuando el mesero lo pide.</span></li>
                  <li><b>Reimpresión marcada</b><span>La copia dice que es copia, para preparar una sola vez.</span></li>
                  <li><b>Pedidos de Rappi integrados</b><span>Entran solos a tu caja y a cocina, sin capturarlos a mano.</span></li>
                </ul>
              </div>
              <div>
                <h3>Caja</h3>
                <ul>
                  <li><b>Cuentas separadas y abonos</b><span>Cada comensal paga lo suyo; el resto queda en la mesa.</span></li>
                  <li><b>Descuentos con autorización</b><span>Con motivo y con el nombre de quien lo aprobó.</span></li>
                  <li><b>Reservaciones y pedidos programados</b><span>Con anticipo, y salen a cocina el día que toca.</span></li>
                  <li><b>Corte de caja guiado</b><span>Efectivo esperado, gastos, retiros e ingresos en una pantalla.</span></li>
                  <li><b>Facturación electrónica</b><span>Tu cliente se factura solo, con el QR de su ticket.</span></li>
                </ul>
              </div>
              <div>
                <h3>Dueños</h3>
                <ul>
                  <li><b>Ventas en vivo</b><span>Lo cobrado y lo que sigue abierto, desde donde estés.</span></li>
                  <li><b>Sobres y saldo de tarjeta</b><span>Renta, luz y nómina apartadas día con día.</span></li>
                  <li><b>Nómina con checador</b><span>Horas, retardos y pago, con el archivo de tu reloj.</span></li>
                  <li><b>Bitácora y alertas</b><span>Cada cancelación, descuento, cortesía y reimpresión, con quién la hizo y a qué hora.</span></li>
                  <li><b>Encuestas por mesero</b><span>Tu cliente califica desde el código de su cuenta y tú ves cómo atiende cada quien.</span></li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className="q-sec" style={{ paddingTop: 0 }}>
          <div className="q-wrap">
            <h2 className="q-display q-h2">Incluido en todos los planes</h2>
            <p className="q-sub">Lo que en otros sistemas se cobra como módulo aparte, aquí viene desde Comanda.</p>
            <div className="q-incl">
              {included.map(([title, text]) => <div key={title}><p className="n">{title}</p><p>{text}</p></div>)}
            </div>
          </div>
        </section>

        <section className="q-sec" id="planes" style={{ paddingTop: 0 }}>
          <div className="q-wrap">
            <h2 className="q-display q-h2">{launchOn ? 'Planes con precio de lanzamiento' : 'Planes'}</h2>
            <p className="q-sub">{launchOn ? 'Contrata antes del 1 de marzo de 2027 y tu precio queda congelado durante 12 meses.' : 'Un precio por sucursal, con usuarios y dispositivos ilimitados.'}</p>
            <Plans />
            <p className="q-letra">Precio por sucursal, en pesos mexicanos. Desde tu segunda sucursal, 20% menos en cada una. La prueba de 14 días incluye todas las funciones y empieza sin tarjeta. Sin plazo forzoso: cancelas cuando quieras desde tu cuenta.</p>
            <p className="q-letra">Módulos que sumas a tu plan por $99 al mes cada uno: en Comanda, facturación electrónica con 50 folios, pantalla de cocina y barra, y carta en línea con pedidos; en Salón y Dueño, 100 folios de factura más.</p>

            <h3 className="q-display q-h3" id="comparativa">Qué incluye cada plan</h3>
            <div className="q-cmp" role="table" aria-label="Comparativa de planes">
              <div className="q-cmp-head" role="row">
                <span role="columnheader">Función</span>
                {plans.map((plan) => <span key={plan.tier} role="columnheader">{plan.name}</span>)}
              </div>
              {compare.map((block) => (
                <div key={block.group} role="rowgroup">
                  <p className="q-cmp-group">{block.group}</p>
                  {block.rows.map(([label, a, b, c]) => (
                    <div key={label} className="q-cmp-row" role="row">
                      <span role="cell">{label}</span>
                      <span role="cell"><Mark3 value={a} /></span>
                      <span role="cell"><Mark3 value={b} /></span>
                      <span role="cell"><Mark3 value={c} /></span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="q-sec dark">
          <div className="q-wrap q-origen">
            <div>
              <h2 className="q-display q-h2">De restaurantera a restauranteros</h2>
              <p>Quadre lo creó la dueña de dos restaurantes en Tulancingo, Hidalgo, para operar sus propios turnos: un sports bar y un restaurante de comfort food. Cada función resolvió primero un problema real de su caja, su cocina o su nómina, y hoy está lista para la tuya.</p>
            </div>
            <div className="q-lugares">
              <div><b>Donde Siempre</b><span>Comfort food, con salón, para llevar y pedidos a domicilio.</span></div>
              <div><b>Tulanyork</b><span>Sports bar, con barra, cocina y noches de alto volumen.</span></div>
            </div>
          </div>
        </section>

        <section className="q-sec" id="preguntas">
          <div className="q-wrap">
            <h2 className="q-display q-h2">Preguntas frecuentes</h2>
            <div className="q-faq">
              <details>
                <summary>¿Qué equipo necesito?</summary>
                <p>Quadre funciona en el navegador de cualquier computadora, tablet o celular con internet. Para imprimir comandas y cuentas usas tus impresoras de tickets conectadas a una computadora con Windows.</p>
              </details>
              <details>
                <summary>¿Cómo cargo mi menú?</summary>
                <p>Desde Configuración, por categorías, con opciones, extras y promociones por día. Si lo prefieres, escríbenos y lo vemos contigo.</p>
              </details>
              <details>
                <summary>¿Cuántas personas pueden usarlo?</summary>
                <p>Todas las que necesites. Cada mesero, cajero y gerente entra con su propio PIN, y el precio se mantiene igual.</p>
              </details>
              <details>
                <summary>¿Qué pasa cuando termina la prueba?</summary>
                <p>Eliges el plan que te acomode y pagas con tarjeta, mes a mes. Tu menú, tus mesas y tus ventas quedan guardados.</p>
              </details>
              <details>
                <summary>¿Tiene facturación electrónica?</summary>
                <p>Sí. Cada ticket lleva un QR para que tu cliente genere su factura por su cuenta, y tú tienes el detalle de ventas por día y por forma de pago para tu contabilidad. Salón incluye 100 folios al mes y Dueño 300; en Comanda se agrega como módulo por $99 al mes con 50 folios. Cada folio adicional cuesta $1.</p>
              </details>
              <details>
                <summary>¿Cómo funcionan las encuestas?</summary>
                <p>Cada cuenta impresa lleva un código. Tu cliente lo escanea, contesta cuatro preguntas y deja un comentario si quiere. Tú ves el promedio general, el de cada mesero y un aviso cuando entra una calificación baja, para atenderla ese mismo día.</p>
              </details>
              <details>
                <summary>¿Se conecta con Rappi?</summary>
                <p>Sí. Los pedidos de Rappi llegan directo a tu caja y a cocina, y sus ventas salen separadas en tu corte.</p>
              </details>
              <details>
                <summary>¿Puedo tener varias sucursales?</summary>
                <p>Sí. Cada sucursal lleva su propio menú, sus mesas, su caja y su plan, y tú las ves todas desde una sola cuenta, con las ventas de todas en un mismo reporte. El menú de una se copia a otra en un paso. La agregas desde Plan y pago y empieza con 14 días de prueba. Cada sucursal contrata su plan, y desde la segunda pagas 20% menos mientras mantengas las dos contratadas: dos sucursales en Salón son $449 y $359 al mes, más IVA.</p>
              </details>
            </div>
          </div>
        </section>

        <section className="q-fin">
          <div className="q-wrap">
            <h2 className="q-display">Abre tu próximo turno con Quadre</h2>
            <a className="q-btn big" href={signup()}>Empieza gratis 14 días</a>
          </div>
        </section>
      </main>

      <footer className="q-pie">
        <div className="q-wrap">
          <span>Quadre, punto de venta de restaurantera a restauranteros. Hecho en Tulancingo, Hidalgo.</span>
          <nav aria-label="Legal y contacto">
            <a href="/terminos.html">Términos</a>
            <a href="/privacidad.html">Privacidad</a>
            <a href="mailto:hola@quadre.mx">hola@quadre.mx</a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
