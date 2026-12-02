import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Reason } from '@/api/types'
import { ReasonList } from './common'

const r = (code: string, severity: string, message: string): Reason => ({ code, severity, message, component: null, overridable: true })

describe('ReasonList', () => {
  it('shows the worst problems first and collapses the rest', async () => {
    render(<ReasonList max={2} reasons={[
      r('fits_time', 'good', 'Fits the time'),
      r('hours_unknown', 'warn', 'Opening hours unknown'),
      r('distance_not_allowed', 'block', 'Only local trips allowed'),
      r('no_votes', 'info', 'No votes yet'),
    ]} />)
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Only local trips allowed')
    expect(items[1]).toHaveTextContent('Opening hours unknown')
    expect(screen.queryByText('Fits the time')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show 2 more' }))
    expect(screen.getByText('Fits the time')).toBeInTheDocument()
    expect(screen.getByLabelText('Blocked')).toBeInTheDocument()
  })

  it('renders comment-like text as text, not HTML', () => {
    render(<ReasonList reasons={[r('x', 'info', '<b>bold</b>')]} />)
    expect(screen.getByText('<b>bold</b>')).toBeInTheDocument()
  })
})
