// Keep the original SVG intact until a pointer actually drags the mark.
;(() => {
  'use strict'
  const clamp=(t,a,b)=>Math.max(a,Math.min(b,t))
  const pair=(x,y)=>[+x.toFixed(2),+y.toFixed(2)]
  function bez(a,b,c,t){
    return a.map((v,i)=>+(v*(1-t)**2+2*b[i]*t*(1-t)+c[i]*t*t).toFixed(2))
  }
  function net(x,y){
    const u=x-74,v=y-50
    const A=[9,14],B=[110,6],C=[113,111],D=[5,114]
    const t=pair(58+.14*u,39+.19*v),r=pair(84+.19*u,55+.13*v)
    const f=pair(55+.08*u,88+.21*v),l=pair(29+.13*u,65+.06*v)
    const p=pair(x,y)
    return [
      'M'+A+'Q'+t+' '+B+'Q'+r+' '+C+'Q'+f+' '+D+'Q'+l+' '+A+'Z',
      'M'+bez(A,t,B,.27)+'Q'+pair(63+.50*u,49+.4*v)+' '+bez(D,f,C,.31),
      'M'+bez(A,t,B,.62)+'Q'+pair(x-3,y-17)+' '+p+'Q'+pair(x-14,69+.45*v)+' '+bez(D,f,C,.63),
      'M'+bez(A,l,D,.30)+'Q'+pair(39+.24*u,35+.18*v)+' '+p+'Q'+pair((x+94)/2,y-1)+' '+bez(B,r,C,.26),
      'M'+bez(A,l,D,.61)+'C'+pair(32+.2*u,54+.48*v)+' '+pair(x-18,y+13)+' '+p+'Q'+pair((x+91)/2,y+12)+' '+bez(B,r,C,.58),
      'M'+D+'Q'+pair(48+.28*u,75+.40*v)+' '+bez(B,r,C,.79)
    ].join(' ')
  }

  for (const svg of document.querySelectorAll('.brand > svg')) {
    const brand = svg.parentElement
    const path = svg.querySelector('path'), dot = svg.querySelector('circle')
    if (!path || !dot) continue
    const d = path.getAttribute('d'), cx = dot.getAttribute('cx'), cy = dot.getAttribute('cy')
    let pointer = null, dragged = false, frame = 0

    function paint(x, y) {
      path.setAttribute('d', net(x, y))
      dot.setAttribute('cx', x)
      dot.setAttribute('cy', y)
    }
    function restore() {
      frame = 0
      path.setAttribute('d', d)
      dot.setAttribute('cx', cx)
      dot.setAttribute('cy', cy)
    }
    function release(e) {
      if (pointer?.id !== e.pointerId) return
      pointer = null
      if (!dragged) return
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return restore()

      // Closed-form damped spring. Identical timing across display refresh rates.
      const dx = dot.getAttribute('cx') - cx, dy = dot.getAttribute('cy') - cy
      const start = performance.now()
      function step(now) {
        const t = Math.max(0, now - start) / 1000
        if (t >= .55) return restore()
        const k = Math.exp(-11*t) * (Math.cos(13*t) + 11/13*Math.sin(13*t))
        paint(+cx + dx*k, +cy + dy*k)
        frame = requestAnimationFrame(step)
      }
      frame = requestAnimationFrame(step)
    }
    brand.addEventListener('pointerdown', e => {
      if (e.isPrimary && e.button === 0) dragged = false
    }, true)
    brand.addEventListener('dragstart', e => {
      if (pointer || svg.contains(e.target)) e.preventDefault()
    })
    brand.addEventListener('click', e => {
      if (dragged && e.detail) e.preventDefault()
    }, true)
    svg.addEventListener('pointerdown', e => {
      if (pointer || !e.isPrimary || e.button !== 0) return
      svg.setPointerCapture(e.pointerId)
      pointer = { id: e.pointerId, x: e.clientX, y: e.clientY }
    })
    svg.addEventListener('pointermove', e => {
      if (pointer?.id !== e.pointerId) return
      if (!dragged) {
        if (Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) < 4) return
        dragged = true
        cancelAnimationFrame(frame)
      }
      const rect = svg.getBoundingClientRect()
      paint(clamp((e.clientX - rect.left)*120/rect.width, 50, 88),
            clamp((e.clientY - rect.top)*120/rect.height, 35, 70))
    })
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      svg.addEventListener(name, release)
    }
  }
})()
