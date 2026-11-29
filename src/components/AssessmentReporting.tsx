import { competencyNames } from '../chapters/shield'
import type { AssessmentSummary, ExportKind } from '../multiplayer/assessment'
import { Button } from './ui'

function rate(part: number, total: number) {
  return total ? `${part}/${total} (${Math.round(part / total * 100)}%)` : `${part}/${total}`
}

export function AssessmentReporting({ summary, busy, onRefresh, onExport }: {
  summary?: AssessmentSummary; busy: boolean; onRefresh: () => void; onExport: (kind: ExportKind) => void
}) {
  return <section className="classroom-assessment-report">
    <h3>Assessment results</h3>
    <div className="lobby-actions">
      <Button className="secondary" disabled={busy} onClick={onRefresh}>Refresh assessment results</Button>
      <Button className="secondary" disabled={busy || !summary} onClick={() => onExport('individual')}>Download individual CSV</Button>
      <Button className="secondary" disabled={busy || !summary} onClick={() => onExport('team')}>Download team CSV</Button>
    </div>
    {summary && <>
      <dl className="classroom-assessment-metrics">
        <div><dt>Admitted</dt><dd>{summary.admitted}</dd></div>
        <div><dt>Started chapter</dt><dd>{rate(summary.started, summary.admitted)}</dd></div>
        <div><dt>Never started</dt><dd>{summary.admitted - summary.started}</dd></div>
        <div><dt>Submitted all six</dt><dd>{rate(summary.completedAll, summary.started)}</dd></div>
        <div><dt>Started, no submissions</dt><dd>{summary.startedWithoutSubmissions}</dd></div>
        <div><dt>Started, incomplete</dt><dd>{summary.incompleteStarted}</dd></div>
        <div><dt>Practised</dt><dd>{rate(summary.practiceParticipants, summary.started)}</dd></div>
        <div><dt>Practice attempts</dt><dd>{summary.practiceAttempts}</dd></div>
        <div><dt>Teams started</dt><dd>{rate(summary.teamsStarted, summary.teamsFormed)}</dd></div>
        <div><dt>Teams that completed</dt><dd>{rate(summary.teamsCompleted, summary.teamsStarted)}</dd></div>
        <div><dt>Reports filed</dt><dd>{rate(summary.reportsFiled, summary.teamsFormed)}</dd></div>
        <div><dt>Overtime among timed finishers</dt><dd>{rate(summary.overtimeCount, summary.overtimeEligible)}</dd></div>
        <div><dt>Average active time for completed missions</dt><dd>{summary.averageDurationMs == null
          ? '—' : `${(summary.averageDurationMs / 60_000).toFixed(1)} min`}</dd></div>
      </dl>
      <div className="classroom-assessment-table">
        <table>
          <caption>Controlled first submissions. Eligible participants are students who started a chapter.</caption>
          <thead><tr><th scope="col">Competency</th><th scope="col">Submitted</th><th scope="col">Missing</th>
            <th scope="col">Mastered among submitted</th><th scope="col">Mastered among eligible</th>
            <th scope="col">Submitted below mastery</th><th scope="col">Mean first score</th></tr></thead>
          <tbody>{summary.competencies.map(row => <tr key={row.id}>
            <th scope="row">{row.id} · {competencyNames[row.id]}</th><td>{rate(row.submitted, summary.started)}</td>
            <td>{summary.started - row.submitted}</td><td>{rate(row.mastered, row.submitted)}</td><td>{rate(row.mastered, summary.started)}</td>
            <td>{row.submitted - row.mastered}</td><td>{row.meanCorrect === null ? '—' : `${row.meanCorrect.toFixed(1)}/${row.maximum}`}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>Results expire {new Date(summary.expiresAt).toLocaleDateString()}. Use the CSVs for authorised classroom reporting.</p>
    </>}
  </section>
}
