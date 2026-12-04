import {
  Chart,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  ScatterController,
  Tooltip,
} from 'chart.js';

const axisColor = '#94a1b0';
const axisBorder = '#354253';

const zeroReferenceLine = {
  id: 'zeroReferenceLine',
  afterDraw(chart) {
    const scale = chart.scales.y;
    if (!scale || scale.min > 0 || scale.max < 0) return;
    const { left, right } = chart.chartArea;
    const y = scale.getPixelForValue(0);
    const context = chart.ctx;
    context.save();
    context.strokeStyle = '#8290a2';
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
    context.restore();
  },
};

Chart.register(ScatterController, LinearScale, PointElement, LineElement, Tooltip, Legend, zeroReferenceLine);

export class WaveformChart {
  constructor(canvas, { label, color, unit, yMin, yMax, yStep, autoScale = false }) {
    this.autoScale = autoScale;
    this.initialYAxis = { min: yMin, max: yMax, stepSize: yStep };
    this.chart = new Chart(canvas, {
      type: 'scatter',
      data: {
        datasets: [{
          label,
          data: [],
          showLine: true,
          pointRadius: 0,
          pointHoverRadius: 0,
          pointHitRadius: 8,
          borderColor: color,
          backgroundColor: color,
          borderWidth: 1.8,
          tension: 0,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        parsing: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (items) => `${Number(items[0].parsed.x).toFixed(3)} ms`,
              label: (item) => `${label}: ${Number(item.parsed.y).toFixed(2)} ${unit}`,
            },
          },
        },
        scales: {
          x: {
            type: 'linear',
            min: 0,
            max: 55,
            title: { display: true, text: 'Tempo (ms)', color: axisColor },
            ticks: { stepSize: 10, color: axisColor },
            grid: { display: false },
            border: { color: axisBorder },
          },
          y: {
            type: 'linear',
            min: yMin,
            max: yMax,
            title: { display: true, text: `${label} (${unit})`, color: axisColor },
            ticks: { stepSize: yStep, color: axisColor },
            grid: { display: false },
            border: { color: axisBorder },
          },
        },
      },
    });
  }

  setCapture(capture, values) {
    this.chart.data.datasets[0].data = capture.t.map((time, index) => ({
      x: time,
      y: values[index],
    }));
    this.chart.options.scales.x.max = Math.max(55, capture.t[capture.t.length - 1]);
    if (this.autoScale) this.scaleYAxis(values);
    this.chart.update('none');
  }

  clear() {
    this.chart.data.datasets[0].data = [];
    this.chart.options.scales.x.max = 55;
    this.chart.options.scales.y.min = this.initialYAxis.min;
    this.chart.options.scales.y.max = this.initialYAxis.max;
    this.chart.options.scales.y.ticks.stepSize = this.initialYAxis.stepSize;
    this.chart.update('none');
  }

  scaleYAxis(values) {
    const peak = Math.max(...values.map((value) => Math.abs(value)));
    const stepSize = peak <= 2.5 ? 0.5
      : peak <= 5 ? 1
        : peak <= 10 ? 2
          : peak <= 25 ? 5
            : peak <= 50 ? 10
              : peak <= 100 ? 20
                : 50;
    const limit = Math.max(2.5, Math.ceil(peak / stepSize) * stepSize);
    this.chart.options.scales.y.min = -limit;
    this.chart.options.scales.y.max = limit;
    this.chart.options.scales.y.ticks.stepSize = stepSize;
  }

  resize() {
    this.chart.resize();
    this.chart.update('none');
  }

  destroy() {
    this.chart.destroy();
  }
}
