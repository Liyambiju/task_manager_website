(function () {
  const input = document.getElementById('searchInput');
  const rows = Array.from(document.querySelectorAll('.task-row'));
  const fill = document.getElementById('progressFill');
  const text = document.getElementById('progressText');
  if (!input || !fill || !text || rows.length === 0) {
    return;
  }

  function updateProgress(visibleRows) {
    const total = visibleRows.length;
    const completed = visibleRows.filter((row) => row.dataset.completed === 'true').length;
    const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
    fill.style.width = `${percent}%`;
    text.innerHTML = `Progress: <strong>${completed}/${total}</strong> completed (${percent}%)`;
  }

  function filterRows() {
    const q = input.value.trim().toLowerCase();
    const visibleRows = [];

    rows.forEach((row) => {
      const haystack = row.dataset.search || '';
      const show = !q || haystack.includes(q);
      row.style.display = show ? '' : 'none';
      if (show) {
        visibleRows.push(row);
      }
    });

    updateProgress(visibleRows);
  }

  input.addEventListener('input', filterRows);
  filterRows();
})();
