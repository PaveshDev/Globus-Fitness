import { useRef, useState } from 'react'
import { equipment, photoUrl } from '../../data/gym.js'
import GymImage from '../common/GymImage.jsx'

const filters = ['Featured', 'All equipment', 'Strength', 'Cardio & core']

export default function EquipmentSection() {
  const [filter, setFilter] = useState('Featured')
  const [selected, setSelected] = useState(null)
  const preview = useRef(null)
  const visible = equipment.filter((item) => filter === 'All equipment' || (filter === 'Featured' ? item.featured : item.category === filter))

  return (
    <section id="equipment" className="section equipment-section" aria-labelledby="equipment-title">
      <div className="container">
        <div className="section-heading">
          <h2 id="equipment-title">On the gym floor</h2>
          <div className="equipment-filters" role="group" aria-label="Filter equipment">
            {filters.map((item) => <button key={item} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}
          </div>
        </div>
        <p className="sr-only" aria-live="polite">{visible.length} equipment items shown.</p>
        <div className="equipment-grid">
          {visible.map((item) => (
            <article className="equipment-card" key={item.id}>
              <button className="equipment-photo" aria-label={`Enlarge ${item.name} photo`} aria-haspopup="dialog"
                onClick={() => {
                  setSelected(item)
                  preview.current.showModal()
                }}>
                <GymImage src={photoUrl(item.image, 800)} alt={item.alt} width="800" height="600" loading="lazy" decoding="async" />
                <span aria-hidden="true">+</span>
              </button>
              <div className="equipment-copy"><span className="equipment-category">{item.category}</span><h3>{item.name}</h3><p>{item.description}</p></div>
            </article>
          ))}
        </div>
        <dialog className="machine-preview" ref={preview} aria-label={selected?.name || 'Equipment preview'}
          onClick={event => { if (event.target === event.currentTarget) preview.current.close() }}>
          <button aria-label="Close preview" onClick={() => preview.current.close()}>×</button>
          {selected && <figure>
            <GymImage key={selected.id} src={selected.image} alt={selected.alt} />
            <figcaption>{selected.name}</figcaption>
          </figure>}
        </dialog>
      </div>
    </section>
  )
}

