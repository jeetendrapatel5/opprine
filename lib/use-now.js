import { useSyncExternalStore } from 'react'

function subscribeToMinute(onTick) {
  const id = setInterval(onTick, 60_000)
  return () => clearInterval(id)
}

const getMinute = () => Math.floor(Date.now() / 60_000) * 60_000
const getServerNow = () => null

// Keep server and hydration markup the same, then use the viewer's clock.
export function useNow() {
  return useSyncExternalStore(subscribeToMinute, getMinute, getServerNow)
}
