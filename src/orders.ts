// Demo data so the starter answers real questions out of the box.
// Replace these two functions with calls to your product's API.

export type Order = {
  id: string
  item: string
  status: 'processing' | 'shipped' | 'delivered'
  eta?: string
  deliveredOn?: string
  returnable: boolean
}

const orders: Record<string, Order> = {
  'A1001': { id: 'A1001', item: 'Trail running shoes', status: 'shipped', eta: 'Thursday', returnable: false },
  'A1002': { id: 'A1002', item: 'Rain jacket', status: 'delivered', deliveredOn: 'Monday', returnable: true },
  'A1003': { id: 'A1003', item: 'Water bottle', status: 'processing', returnable: false },
}

export async function findOrder(orderId: string): Promise<Order | undefined> {
  return orders[orderId.trim().toUpperCase()]
}

export async function createReturn(orderId: string, reason: string): Promise<{ returnId: string; label: string }> {
  const id = orderId.trim().toUpperCase()
  return { returnId: `R-${id}`, label: `https://example.com/returns/R-${id}.pdf` }
}
