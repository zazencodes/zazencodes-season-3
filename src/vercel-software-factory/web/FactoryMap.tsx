import './diagrams.css'

const notes = [
  'Copy your latest commit into a new sandbox',
  'Every step runs in the sandbox',
  'The approved diff comes back as a branch',
]

function Callout({ x, y, number }: { x: number; y: number; number: number }) {
  return <g transform={`translate(${x} ${y})`}>
    <circle r="15"/>
    <text textAnchor="middle" y="5" fontWeight="700" fill="#191919">{number}</text>
  </g>
}

export function FactoryMap() {
  return <div className="factory-diagram" role="region" aria-label="Factory architecture" tabIndex={0}>
    <svg viewBox="0 0 1440 606" role="img" aria-label="Example workflow: three jobs copy the latest commit into separate Vercel sandboxes, use AI Gateway models and produce previews. An approved change returns as a branch.">
      <g className="diagram-muted" fontWeight="500" letterSpacing=".5">
        <text x="38" y="37">YOUR COMPUTER</text>
        <text x="558" y="37">VERCEL SANDBOX</text>
        <text x="1149" y="37">VERCEL AI GATEWAY</text>
      </g>
      <text x="979" y="37" textAnchor="end" className="diagram-muted">Example jobs</text>
      <rect x="38" y="67" width="340" height="510" rx="10" fill="none" stroke="#333" strokeDasharray="4 4"/>
      <g fill="#222" stroke="#474747">
        <rect x="68" y="107" width="280" height="90" rx="10"/>
        <rect x="68" y="247" width="280" height="90" rx="10"/>
        <rect x="68" y="417" width="280" height="110" rx="10"/>
      </g>
      <g className="diagram-label">
        <text x="88" y="142">Your repo</text>
        <text x="88" y="282">Factory board</text>
        <text x="88" y="454">Approved change</text>
      </g>
      <text x="88" y="172" className="diagram-mono">main</text>
      <text x="88" y="312" className="diagram-muted">jobs, models, approvals</text>
      <text x="88" y="489" className="diagram-mono">branch factory/job-003</text>

      {[1, 2, 3].map((number, i) => <g key={number} transform={`translate(558 ${87 + 180 * i})`}>
        <rect width="420" height="140" rx="10" fill="#222" stroke="#6b6b6b"/>
        <text x="25" y="36" className="diagram-mono">job-00{number}</text>
        <text x="25" y="72" className="diagram-label">fx: spec → build → check</text>
        <text x="25" y="106" className="diagram-muted">preview URL</text>
        <path d="M0 50l-8 -6v12Z" fill="#999"/>
        <path d="M420 70l8 -6v12Z" fill="var(--gateway)"/>
      </g>)}
      <g fill="none" strokeWidth="2">
        <path stroke="#999" d="M348 152C430 152 458 137 550 137 M348 152C450 152 450 317 550 317 M348 152C450 152 450 497 550 497"/>
        <path stroke="var(--gateway)" d="M1149 162C1080 162 1050 157 986 157 M1149 162C1070 162 1074 337 986 337 M1149 162C1070 162 1074 517 986 517"/>
        <path stroke="#eee" strokeDasharray="6 5" d="M558 552C473 552 451 472 362 472"/>
      </g>
      <path d="M356 472l8 -6v12Z"/>
      <Callout number={1} x={408} y={147}/>
      <Callout number={3} x={468} y={517}/>

      <rect x="1149" y="67" width="250" height="190" rx="10" fill="#1e2939" stroke="var(--gateway)"/>
      {[0, 1, 2].map(i => <g key={i} transform={`translate(1174 ${92 + 50 * i})`}>
        <rect width="200" height="36" rx="10" fill="#191919" stroke="#474747"/>
        <text x="16" y="24" className="diagram-mono">{i ? '↳ fallback' : 'main model'}</text>
      </g>)}
      {notes.map((note, i) => <g key={note} transform={`translate(1084 ${472 + 44 * i})`}>
        <Callout number={i + 1} x={0} y={0}/>
        <text x="26" y="5" className="diagram-muted">{note}</text>
      </g>)}
    </svg>
  </div>
}
