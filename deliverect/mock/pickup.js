// Pickup-board DOM builders shared by the pickup screen and the manage tab.
(() => {
  const { channels } = DeliverectModel;

  function groupByStatus(orders) {
    const groups = {};
    for (const order of orders) (groups[order.status] ??= []).push(order);
    return groups;
  }

  // One icon+label row per [asset, text, className] entry. variant 'card' matches the pickup
  // screen's card-row markup, 'manage' the manage tab's manage-cell markup.
  function createOrderRow(order, entries, variant) {
    const rows = [];
    const idClass = variant === 'card' ? 'order-id' : 'manage-id';
    for (const [asset, text, className] of entries) {
      const row = document.createElement('div');
      row.className = variant === 'card'
        ? `card-row ${className === 'detail' ? 'detail' : ''}`
        : `manage-cell ${className}`;
      const icon = document.createElement('img');
      icon.src = `assets/${asset}`;
      icon.alt = className === idClass ? `${order.channel} logo` : '';
      const label = document.createElement('span');
      if (variant === 'card') label.className = className;
      label.textContent = text;
      row.append(icon, label);
      rows.push(row);
    }
    return rows;
  }

  function createEmptyState() {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'No orders';
    return empty;
  }

  function renderPickupOrders(board, visible, settings) {
    const groups = groupByStatus(visible);
    for (const [status, title] of [['ready', 'Ready for pickup'], ['preparing', 'Preparing'], ['queue', 'In the queue']]) {
      if (status === 'preparing' && !settings.preparing || status === 'queue' && !settings.queue) continue;
      const section = document.createElement('section');
      section.className = 'section';
      const heading = document.createElement('h2');
      heading.textContent = title;
      const cards = document.createElement('div');
      cards.className = 'cards';
      for (const order of groups[status] ?? []) {
        const card = document.createElement('article');
        card.className = 'card';
        card.dataset.orderId = order.id;
        card.setAttribute('aria-label', `Order ${order.id}, ${order.brand}, ${title}`);
        card.append(...createOrderRow(order, [
          [channels[order.channel], `#${order.id}`, 'order-id'],
          ['store.svg', order.brand, 'detail'],
          ['courier.svg', order.courier, 'detail'],
          ['customer.svg', order.customer, 'detail'],
        ], 'card'));
        if (order.status === 'ready') {
          const corner = document.createElement('div');
          corner.className = 'ribbon-corner';
          const ribbon = document.createElement('span');
          ribbon.className = 'ribbon-text';
          ribbon.textContent = 'Ready';
          card.append(corner, ribbon);
        } else if (settings.timer) {
          const timer = document.createElement('span');
          timer.className = 'timer';
          timer.textContent = `in ${order.time}`;
          card.append(timer);
        }
        cards.append(card);
      }
      if (!cards.children.length) cards.append(createEmptyState());
      section.append(heading, cards);
      board.append(section);
    }
  }

  globalThis.DeliverectPickup = { renderPickupOrders, createOrderRow, createEmptyState, groupByStatus };
})();
