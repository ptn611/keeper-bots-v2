import { BN, PositionDirection, isVariant } from '@velocity-exchange/sdk';

/**
 * Keeper-managed watermark for armed trailing stops.
 * Long (buy) trailing stop tracks the LOW watermark (min);
 * Short (sell) trailing stop tracks the HIGH watermark (max).
 */
export function updateTrailingWatermark(
	previous: BN | undefined,
	price: BN,
	direction: PositionDirection
): BN {
	if (!previous) return price;
	if (isVariant(direction, 'short')) {
		return previous.gt(price) ? previous : price;
	}
	return previous.lt(price) ? previous : price;
}

/** Contract stop-price formula (ceil), used as keeper pre-check. */
export function calculateTrailingStopPrice(
	watermark: BN,
	callbackBps: BN,
	direction: PositionDirection
): BN {
	const delta = watermark.mul(callbackBps).add(new BN(9999)).div(new BN(10000));
	return isVariant(direction, 'short')
		? watermark.sub(delta)
		: watermark.add(delta);
}
