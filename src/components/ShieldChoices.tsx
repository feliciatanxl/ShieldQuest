export function ShieldChoices<Id extends string>({ label, options, selected, onChoose }: {
  label: string
  options: readonly { id: Id; text: string }[]
  selected?: Id
  onChoose: (id: Id) => void
}) {
  return <div className="ripple-options lead-options" role="group" aria-label={label}>
    {options.map((option, index) => <button type="button" key={option.id} aria-pressed={selected === option.id}
      autoFocus={selected === option.id || (!selected && index === 0)} onClick={() => onChoose(option.id)}>{option.text}</button>)}
  </div>
}
