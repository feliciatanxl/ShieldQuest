import { useEffect, useRef, useState } from 'react'
import { Coins } from 'lucide-react'
import { cosmeticState, cosmetics, equipmentSlots, findCosmetic, purchaseKey, slotNames, withEquipment,
  type Cosmetic, type EquipmentSlot } from '../chapters/cosmetics'
import type { ProgressionProfile } from '../chapters/rewards'
import { LobbyClient, type LobbyState } from '../multiplayer/client'
import type { Avatar } from '../state/avatar'
import { buySoloCosmetic, equipSoloCosmetic } from '../state/guardianStorage'
import { AvatarSprite } from './AvatarSprite'
import { Button, Modal } from './ui'
import './guardianShop.css'

type PendingPurchase = { itemId: string; id: string }
const pendingKey = (endpoint: string) => `shieldquest.pending-purchase:${endpoint}`

function loadPurchase(endpoint: string): PendingPurchase | undefined {
  try {
    const record = JSON.parse(localStorage.getItem(pendingKey(endpoint)) ?? 'null') as PendingPurchase | null
    if (record && /^[a-f0-9-]{36}$/.test(record.id) && findCosmetic(record.itemId)) return record
  } catch { /* The current tab can still retry. */ }
}

function storePurchase(endpoint: string, purchase?: PendingPurchase) {
  try {
    if (purchase) localStorage.setItem(pendingKey(endpoint), JSON.stringify(purchase))
    else localStorage.removeItem(pendingKey(endpoint))
  } catch { /* The server keeps the original receipt. */ }
}

export function GuardianShop({ avatar, solo, endpoint, initialView, onSolo, onClose, readOnly }: {
  avatar: Avatar; solo?: ProgressionProfile; endpoint?: string; initialView: 'shop' | 'wardrobe';
  onSolo?: (profile: ProgressionProfile) => void; onClose: () => void; readOnly?: boolean
}) {
  const [mode, setMode] = useState<'solo' | 'online'>('solo')
  const [view, setView] = useState(initialView)
  const [selection, setSelection] = useState<Cosmetic>()
  const [confirm, setConfirm] = useState(false)
  const [localBusy, setLocalBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [remote, setRemote] = useState<LobbyState>({ connection: 'connecting', room: null })
  const [pending, setPending] = useState(() => endpoint ? loadPurchase(endpoint) : undefined)
  const sentPurchase = useRef<string>(undefined)
  const connection = useRef<LobbyClient>(null)

  useEffect(() => {
    if (mode !== 'online' || !endpoint || readOnly) return
    setRemote({ connection: 'connecting', room: null })
    sentPurchase.current = undefined
    const client = new LobbyClient(endpoint, setRemote, () => {}, undefined, undefined, true)
    connection.current = client
    return () => {
      client.stop()
      connection.current = null
    }
  }, [endpoint, mode, readOnly])

  useEffect(() => {
    if (mode !== 'online' || !endpoint || remote.connection !== 'online' || remote.pending) return
    if (pending && remote.progressionResponseId === pending.id && remote.progression?.purchase?.id === purchaseKey(pending.id)) {
      setNotice(`Purchased ${findCosmetic(pending.itemId)?.name ?? 'cosmetic'}.`)
      setPending(undefined)
      storePurchase(endpoint)
      return
    }
    if (pending && sentPurchase.current !== pending.id) {
      sentPurchase.current = pending.id
      connection.current?.perform({ type: 'BUY_COSMETIC', itemId: pending.itemId }, pending.id)
    } else if (!remote.progression && !remote.error) connection.current?.perform({ type: 'GET_PROGRESSION' })
  }, [endpoint, mode, pending, remote])

  const profile = mode === 'solo' ? solo : remote.progression?.profile
  const inventory = profile?.inventory
  const base = withEquipment(avatar, profile)
  const preview = selection ? { ...base, cosmetics: { ...base.cosmetics, [selection.slot]: selection.id } } : base
  const busy = localBusy || (mode === 'online' && (remote.connection !== 'online' || !!remote.pending))
  const items = view === 'shop' ? cosmetics : cosmetics.filter(item => inventory && Object.hasOwn(inventory.owned, item.id))
  const status = selection && cosmeticState(selection, profile)

  function changeView(next: 'shop' | 'wardrobe') {
    setView(next)
    setSelection(undefined)
    setConfirm(false)
    setNotice('')
  }

  async function buy(item: Cosmetic) {
    if (busy || readOnly || !profile) return
    setConfirm(false)
    const id = crypto.randomUUID()
    if (mode === 'online' && endpoint) {
      const purchase = { id, itemId: item.id }
      storePurchase(endpoint, purchase)
      setPending(purchase)
      return
    }
    setLocalBusy(true)
    try {
      const result = await buySoloCosmetic(item.id, id)
      onSolo?.(result.profile)
      setNotice(`Purchased ${item.name}.`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The purchase could not be saved.')
    } finally { setLocalBusy(false) }
  }

  async function equip(slot?: EquipmentSlot, itemId?: string) {
    if (busy || readOnly || !profile) return
    if (mode === 'online') {
      connection.current?.perform({ type: 'EQUIP_COSMETIC', slot, itemId })
      return
    }
    setLocalBusy(true)
    try {
      onSolo?.(await equipSoloCosmetic(slot, itemId))
      setNotice(itemId ? 'Item equipped.' : 'Appearance restored for the selected slots.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Your appearance could not be saved.')
    } finally { setLocalBusy(false) }
  }

  return <Modal title={view === 'shop' ? 'Guardian Shop' : 'Cosmetic Wardrobe'} className="guardian-shop" onClose={onClose}>
    <div className="wardrobe-controls">
      <Button className="secondary" aria-pressed={view === 'shop'} onClick={() => changeView('shop')}>Shop</Button>
      <Button className="secondary" aria-pressed={view === 'wardrobe'} onClick={() => changeView('wardrobe')}>Wardrobe</Button>
      {endpoint && !readOnly && <label>Coin wallet <select value={mode} disabled={mode === 'online' && !!remote.pending}
        onChange={event => { setMode(event.target.value as 'solo' | 'online'); changeView(view) }}>
        <option value="solo">Solo</option><option value="online">Online multiplayer</option>
      </select></label>}
    </div>
    {readOnly && <p>Classroom seats can preview items. Purchases and equipment use a solo or ordinary multiplayer wallet.</p>}
    {profile ? <p className="wardrobe-balance"><Coins size={18} aria-hidden="true" /> {profile.coins} Guardian Coins</p>
      : <p role="status">{readOnly ? 'Catalogue preview' : 'Retrieving your wallet…'}</p>}
    <div className="wardrobe-stage">
      <div className="wardrobe-avatar" aria-label="Character preview"><AvatarSprite avatar={preview} /></div>
      <div><h3>{selection?.name ?? 'Your Guardian'}</h3>
        <p>{selection?.description ?? 'Choose an item to preview it on your avatar.'}</p>
        {selection && <p>{slotNames[selection.slot]} · {selection.price} coins · {status}</p>}
      </div>
    </div>
    {view === 'wardrobe' && <ul className="wardrobe-slots" aria-label="Equipment slots">
      {equipmentSlots.map(slot => <li key={slot}>{slotNames[slot]} · {findCosmetic(inventory?.equipped[slot] ?? '')?.name ?? 'Default appearance'}</li>)}
    </ul>}
    {!items.length && <p>Your wardrobe will show the cosmetics you own.</p>}
    <ul className="wardrobe-items">
      {items.map(item => <li key={item.id}>
        <button type="button" className="wardrobe-item" aria-label={`Preview ${item.name}`}
          aria-pressed={selection?.id === item.id} onClick={() => { setSelection(item); setConfirm(false); setNotice('') }}>
          <AvatarSprite avatar={{ ...base, cosmetics: { ...base.cosmetics, [item.slot]: item.id } }} />
          <strong>{item.name}</strong>
          <small>{item.price} coins · {cosmeticState(item, profile)}</small>
        </button>
      </li>)}
    </ul>
    {selection?.minimumLevel && <p>Requires Guardian level {selection.minimumLevel}.</p>}
    {selection?.chapterId && <p>Requires completion of the associated chapter.</p>}
    <div className="wardrobe-controls">
      {!readOnly && selection && (confirm ? <>
        <Button className="primary" disabled={busy || status !== 'Available'} onClick={() => void buy(selection)}>Confirm purchase</Button>
        <Button className="secondary" onClick={() => setConfirm(false)}>Cancel purchase</Button>
      </> : <>{status === 'Available' && <Button className="primary" disabled={busy || (mode === 'online' && !!pending)}
        onClick={() => setConfirm(true)}>Buy for {selection.price} coins</Button>}
        {status === 'Owned' && <Button className="primary" disabled={busy} onClick={() => void equip(selection.slot, selection.id)}>Equip item</Button>}
        {status === 'Equipped' && <Button className="secondary" disabled={busy} onClick={() => {
          setSelection(undefined)
          void equip(selection.slot)
        }}>Unequip item</Button>}
      </>)}
      {!readOnly && view === 'wardrobe' && <Button className="secondary" disabled={busy || !Object.keys(inventory?.equipped ?? {}).length}
        onClick={() => { setSelection(undefined); void equip() }}>Restore default appearance</Button>}
      {mode === 'online' && pending && remote.error && <Button className="secondary" disabled={busy} onClick={() =>
        connection.current?.perform({ type: 'BUY_COSMETIC', itemId: pending.itemId }, pending.id)}>Retry purchase</Button>}
      {mode === 'online' && pending && remote.error && <Button className="secondary" disabled={busy} onClick={() => {
        if (endpoint) storePurchase(endpoint)
        setPending(undefined)
        connection.current?.perform({ type: 'GET_PROGRESSION' })
      }}>Refresh wallet</Button>}
    </div>
    {mode === 'online' && remote.connection !== 'online' && <p role="status">Connecting to your multiplayer wallet…</p>}
    {(notice || (mode === 'online' && remote.error)) && <p role="status">{notice || remote.error}</p>}
  </Modal>
}
