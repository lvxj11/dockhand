import { memo } from 'react'
import { theme } from 'antd'
import { Line } from '@ant-design/charts'
import { useIsDark } from '../theme'

export interface TrendPoint {
  time: string
  value: number
}

function TrendLine({ data, height }: { data: TrendPoint[]; height: number }) {
  const { token } = theme.useToken()
  const isDark = useIsDark()

  return (
    <Line
      data={data}
      xField="time"
      yField="value"
      height={height}
      theme={isDark ? { type: 'classicDark' } : { type: 'classic' }}
      axis={{
        x: {
          labelFill: token.colorTextSecondary,
          labelOpacity: 1,
          line: true,
          lineStroke: token.colorTextTertiary,
          lineStrokeOpacity: 1,
          lineLineWidth: 1,
          tickStroke: token.colorTextTertiary,
          tickOpacity: 1,
          tickLineWidth: 1,
        },
        y: {
          labelFill: token.colorTextSecondary,
          labelOpacity: 1,
          line: true,
          lineStroke: token.colorTextTertiary,
          lineStrokeOpacity: 1,
          lineLineWidth: 1,
          tickStroke: token.colorTextTertiary,
          tickOpacity: 1,
          tickLineWidth: 1,
        },
      }}
    />
  )
}

export default memo(TrendLine)
