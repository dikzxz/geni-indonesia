import { useMap } from 'react-leaflet'
import { Polygon } from 'react-leaflet'
import type { SmokePrediction } from './smoke'
import { smokeArrowPolygon } from './smoke'
import { SMOKE_COLORS } from './colors'

const SMOKE_PANE = 'smokePredictionPane'

export default function SmokeLayer({
  predictions,
  onSelect,
}: {
  predictions: SmokePrediction[]
  onSelect: (prediction: SmokePrediction) => void
}) {
  const map = useMap()
  if (!map.getPane(SMOKE_PANE)) {
    const pane = map.createPane(SMOKE_PANE)
    pane.style.zIndex = '450'
    pane.style.pointerEvents = 'auto'
  }

  return <>
    {predictions.map((prediction) => <Polygon
      key={`smoke-${prediction.source.id}`}
      pane={SMOKE_PANE}
      positions={prediction.polygon}
      pathOptions={{ color: SMOKE_COLORS.outline, weight: 1, opacity: 0.65, fillColor: SMOKE_COLORS.fill, fillOpacity: 0.3 }}
      eventHandlers={{ click: (event) => { event.originalEvent.stopPropagation(); onSelect(prediction) } }}
    />)}
    {predictions.flatMap((prediction) => {
      const arrows = prediction.route.filter((point) => point.hour > 0 && point.hour % 6 === 0)
      const last = prediction.route[prediction.route.length - 1]
      if (last && last.hour % 6 !== 0) arrows.push(last)
      return arrows.map((point) => <Polygon
        key={`smoke-arrow-${prediction.source.id}-${point.hour}`}
        pane={SMOKE_PANE}
        positions={smokeArrowPolygon(point)}
        interactive={false}
        pathOptions={{ color: SMOKE_COLORS.arrow, weight: 0.6, opacity: 0.9, fillColor: SMOKE_COLORS.arrow, fillOpacity: 0.85 }}
      />)
    })}
  </>
}
