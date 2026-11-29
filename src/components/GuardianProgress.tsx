import { useState } from 'react'
import { Coins, Sparkles } from 'lucide-react'
import { guardianLevel, type ProgressionProfile, type ProgressionReceipt } from '../chapters/rewards'
import type { Avatar } from '../state/avatar'
import { AvatarSprite } from './AvatarSprite'
import { Button, Modal } from './ui'
import './guardianProgress.css'
import { cosmetics, withEquipment } from '../chapters/cosmetics'

const scopeLabels = { solo: 'Solo on this device', online: 'Multiplayer on this device', classroom: 'This classroom seat' }
const bonusLabels = { 'optional-evidence': 'Optional discoveries', 'optional-objectives': 'Optional objectives' }

export function GuardianXP({ xp = 0, detailed = false }: { xp?: number; detailed?: boolean }) {
  const level = guardianLevel(xp)
  return <>
    <span>Level {level.level}{detailed && ` · ${level.rank}`}</span>
    <progress className="guardian-xp" aria-label="Guardian XP towards next level"
      value={level.span === null ? 1 : level.currentXp} max={level.span ?? 1} />
    {detailed && <small>{level.nextXp === undefined ? 'Highest Guardian level' : `${level.currentXp} / ${level.span} XP towards the next level`}</small>}
  </>
}

export function GuardianStatus({ profile, onOpen }: { profile: ProgressionProfile; onOpen: () => void }) {
  return <button className="dark-panel guardian-status" type="button" onClick={onOpen} aria-label="Guardian Profile">
    <GuardianXP xp={profile.xp} />
    <span><Coins size={14} aria-hidden="true" /> {profile.coins} Guardian Coins</span>
  </button>
}

export function GuardianProfile({ avatar, profiles, onClose, onShop, onWardrobe }: {
  avatar: Avatar; profiles: readonly ProgressionProfile[]; onClose: () => void
  onShop?: () => void; onWardrobe?: () => void
}) {
  const [selected, setSelected] = useState<string>()
  const profile = profiles.find(entry => entry.id === selected) ?? profiles[0]
  return <Modal title="Guardian Profile" className="guardian-profile" onClose={onClose}>
    {profiles.length > 1 && <label className="guardian-profile-picker">Progression profile
      <select value={profile.id} onChange={event => setSelected(event.target.value)}>
        {profiles.map(entry => <option key={entry.id} value={entry.id}>{scopeLabels[entry.scope]}</option>)}
      </select>
    </label>}
    <div className="guardian-profile-hero">
      <AvatarSprite avatar={withEquipment(avatar, profile)} />
      {profile ? <div>
        <p>{scopeLabels[profile.scope]}</p>
        <GuardianXP xp={profile.xp} detailed />
        <p><strong>{profile.xp} total XP</strong> · <strong>{profile.coins} Guardian Coins</strong></p>
      </div> : <p role="status">Guardian progression could not be loaded.</p>}
    </div>
    {profile && <>
      <h3>Completed chapters</h3>
      {Object.keys(profile.chapters).length
        ? <ul>{Object.entries(profile.chapters).map(([id, chapter]) => <li key={id}>
          {chapter.title} · {chapter.completions} {chapter.completions === 1 ? 'completion' : 'completions'}
        </li>)}</ul> : <p>Complete a story chapter to start your record.</p>}
      {profile.recent.length > 0 && <details>
        <summary>Recent rewards</summary>
        <ul>{profile.recent.slice(0, 6).map(reward => <li key={reward.id}>
          {profile.chapters[reward.chapterId]?.title ?? reward.chapterId} · +{reward.earned.xp} XP · +{reward.earned.coins} Guardian Coins
        </li>)}</ul>
      </details>}
      {profile.inventory && <details><summary>Owned cosmetics</summary><ul>
        {cosmetics.filter(item => Object.hasOwn(profile.inventory!.owned, item.id)).map(item =>
          <li key={item.id}>{item.name}{profile.inventory?.equipped[item.slot] === item.id && ' · Equipped'}</li>)}
      </ul></details>}
    </>}
    <div className="wardrobe-controls">
      {onShop && <Button className="secondary" onClick={onShop}>Guardian Shop</Button>}
      {onWardrobe && <Button className="secondary" onClick={onWardrobe}>Cosmetic Wardrobe</Button>}
    </div>
  </Modal>
}

export function MissionReward({ receipt, message, reducedMotion, onRetry }: {
  receipt?: ProgressionReceipt; message?: string; reducedMotion?: boolean; onRetry?: () => void
}) {
  const [animate, setAnimate] = useState(() => !reducedMotion && !matchMedia('(prefers-reduced-motion: reduce)').matches)
  const award = receipt?.reward
  if (!receipt || !award) return <section className="guardian-reward">
    <h2>Mission rewards</h2>
    <p role="status">{message ?? (receipt ? 'This run has no reward for this profile.' : 'Retrieving your mission rewards…')}</p>
    {onRetry && <Button className="secondary" onClick={onRetry}>Retry rewards</Button>}
  </section>
  const previous = guardianLevel(award.beforeXp)
  const level = guardianLevel(award.balance.xp)
  return <section className={`guardian-reward ${animate ? 'guardian-reward-animate' : ''}`}
    onAnimationEnd={event => { if (event.target === event.currentTarget) setAnimate(false) }}>
    <h2><Sparkles aria-hidden="true" size={18} /> Mission rewards</h2>
    <dl>
      <div><dt>{award.reason === 'first' ? 'First completion' : 'Replay completion'}</dt>
        <dd>+{award.base.xp} XP · +{award.base.coins} coins</dd></div>
      {award.bonuses.map(bonus => <div key={bonus.kind}><dt>{bonusLabels[bonus.kind]}</dt>
        <dd>+{bonus.amount.xp} XP · +{bonus.amount.coins} coins</dd></div>)}
      <div className="guardian-reward-total"><dt>Earned this run</dt>
        <dd>+{award.earned.xp} XP · +{award.earned.coins} coins</dd></div>
    </dl>
    {level.level > previous.level && <p className="guardian-level-up" role="status">Level up! {level.rank}</p>}
    <GuardianXP xp={receipt.profile.xp} detailed />
    <p>{receipt.profile.coins} Guardian Coins in your balance</p>
    {animate && <Button className="secondary" onClick={() => setAnimate(false)}>Skip animation</Button>}
  </section>
}
