import { canonical, compare } from './spec.ts'
import { review, pin } from './review.ts'
const { stage, snapshot, actual, desired, approval } = review()
if (snapshot) {
  console.log(compare(desired, actual, stage))
  console.log('Plan digest', approval)
} else {
  console.log('Configuration preview only. Live observations are required to deploy.')
}
console.log('Infrastructure checksum', pin(stage))
for (const [id, value] of Object.entries(desired)) console.log(id, canonical(value))
