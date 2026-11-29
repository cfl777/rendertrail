import { Component, memo } from 'react';

type Options = { compact: boolean };

const Widget = memo(function Widget({ index, options }: { index: number; options: Options }) {
  return (
    <li className={options.compact ? 'compact' : 'roomy'}>
      <strong>{expensive(`Widget ${index}`)}</strong>
      <span>ready</span>
    </li>
  );
});

const INDEXES = Array.from({ length: 200 }, (_, i) => i + 1);

export default class Dashboard extends Component<{}, { title: string }> {
  state = { title: '' };

  render() {
    return (
      <div>
        <input aria-label="Title" value={this.state.title} onChange={(e) => this.setState({ title: e.target.value })} />
        <ul>
          {INDEXES.map((i) => (
            <Widget key={i} index={i} options={{ compact: true }} />
          ))}
        </ul>
      </div>
    );
  }
}


// Stands in for real per-item work (formatting, layout math): some tens of microseconds.
function expensive(text: string): string {
  let hash = 0;
  for (let i = 0; i < 20_000; i += 1) hash = (hash * 31 + text.charCodeAt(i % text.length)) | 0;
  return hash === 42 ? `${text}!` : text;
}
