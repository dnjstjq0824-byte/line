// Room canvas scroll (P2 MessengerView split). Owns the canvas element ref
// and bottom-scroll; no view bindings.
// Extracted verbatim from views/MessengerView.vue.
import { nextTick, ref } from 'vue'

export function useRoomScroll() {
  const messagesCanvasRef = ref<HTMLElement | null>(null)

  // Room open (and late content: images, translations, polls) renders in
  // stages after the call, so pin now, after the render flush, and twice
  // more across the settle window. A single delayed pin stranded rooms at
  // the top whenever first paint landed after it.
  function scrollToBottom() {
    const pin = () => {
      const el = messagesCanvasRef.value
      if (el) el.scrollTop = el.scrollHeight
    }
    pin()
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(pin)
    void nextTick().then(() => {
      pin()
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(pin)
      setTimeout(pin, 150)
      setTimeout(pin, 500)
    })
  }

  return {
    messagesCanvasRef,
    scrollToBottom,
  }
}
