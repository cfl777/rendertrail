import { useEffect, useReducer, useState } from 'react';

type State = { quantity: number; total: number };
type Action = { type: 'quantity'; quantity: number };

const PRICE = 12;

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'quantity':
      return { quantity: action.quantity, total: action.quantity * PRICE };
  }
}

export default function OrderForm() {
  const [text, setText] = useState('');
  const [order, dispatch] = useReducer(reducer, { quantity: 0, total: 0 });

  useEffect(() => {
    dispatch({ type: 'quantity', quantity: Number(text) || 0 });
  }, [text]);

  return (
    <form>
      <input aria-label="Quantity" value={text} onChange={(e) => setText(e.target.value)} />
      <p>
        {order.quantity} × {PRICE} = {order.total}
      </p>
    </form>
  );
}
